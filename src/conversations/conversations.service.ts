import { ConflictException, GoneException, Injectable } from "@nestjs/common";
import { ConversationService } from "../services/conversation.service";
import { LangGraphAgentService } from "../agents/langgraph-agent.service";
import { Status, FunnelStep, Conversation } from "@prisma/client";
import { classifyMessage } from "./message-classifier";
import {
  ABUSE_FAREWELL_MESSAGE,
  AbuseClosedEvent,
  AbuseRule,
  abuseClosureLogLine,
  getAbuseBadStreakLimit,
  getAbuseNoProgressTurnsLimit,
  previousLeadContent,
} from "./abuse-closure";

export const MSG_CONVERSATION_EXPIRED =
  "Esta conversa expirou por inatividade e não aceita novas mensagens.";
export const MSG_CONVERSATION_FINISHED =
  "Esta conversa já foi encerrada e não aceita novas mensagens.";

/**
 * Escreve uma linha de log e devolve `false` se o destino falhar, em vez de
 * propagar a falha: no encerramento, o log vem depois da gravação, e um log
 * indisponível não desfaz o que já foi gravado.
 */
function writeLog(write: () => void): boolean {
  try {
    write();
    return true;
  } catch {
    return false;
  }
}

export interface ProcessMessageOptions {
  // Ouvinte do encerramento por abuso (usado pela F04 para registrar o strike).
  onAbuseClosed?: (event: AbuseClosedEvent) => void | Promise<void>;
}

@Injectable()
export class ConversationsService {
  constructor(
    private readonly conversationService: ConversationService,
    private readonly langGraphAgent: LangGraphAgentService,
  ) {}

  async processMessage(
    phoneNumber: string,
    content: string,
    options?: ProcessMessageOptions,
  ) {
    const conversation =
      await this.conversationService.findOrCreateConversation(phoneNumber);

    // Estado da conversa, não falha do servidor: 410 e 409 chegam ao cliente
    // como estão, porque o controller repassa qualquer HttpException.
    if (conversation.status === Status.expired) {
      throw new GoneException(MSG_CONVERSATION_EXPIRED);
    }

    if (
      conversation.status === Status.qualified ||
      conversation.status === Status.rejected ||
      conversation.status === Status.abuse
    ) {
      throw new ConflictException(MSG_CONVERSATION_FINISHED);
    }

    const userMessage = await this.conversationService.createMessage(
      conversation.id,
      "user",
      content,
    );

    const messages = await this.conversationService.getMessages(
      conversation.id,
    );

    // Classificação pura, antes de qualquer chamada ao LLM (Regras 2 e 5).
    const classification = classifyMessage(
      content,
      previousLeadContent(messages, userMessage?.id),
    );
    const isBadMessage = classification !== "valid";
    const streak = conversation.badStreak + 1;

    if (isBadMessage && streak >= getAbuseBadStreakLimit()) {
      return this.closeForAbuse(conversation, classification, streak, options);
    }

    const messageHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // O limite é lido a cada mensagem e passa ao grafo com o contador: o grafo
    // só decide, quem grava é este serviço (arquitetura.md).
    const noProgressLimit = getAbuseNoProgressTurnsLimit();

    const agentState = await this.langGraphAgent.processMessage(
      phoneNumber,
      messageHistory,
      {
        name: conversation.name,
        age: conversation.age,
        purchaseReason: conversation.purchaseReason,
        qualified: conversation.qualified,
        funnelStep: conversation.funnelStep,
        noProgressTurns: conversation.noProgressTurns,
        noProgressLimit,
      },
    );

    // Encerramento que depende da análise (1 chamada, sem a geração): o grafo
    // decidiu que a etapa não avançou e o contador alcançou o limite. A
    // sequência é a da F02 para este turno (a etapa não avançou), o contador
    // grava o limite e o que a análise extraiu não é gravado (Regras 3 e 5).
    if (agentState.closureRule === "no_progress") {
      return this.closeForAbuse(
        conversation,
        "no_progress",
        isBadMessage ? streak : 0,
        options,
        noProgressLimit,
      );
    }

    const updateData: any = {
      name: agentState.name,
      age: agentState.age ?? undefined,
      purchaseReason: agentState.purchaseReason,
      qualified: agentState.qualified,
      funnelStep: agentState.funnelStep,
    };

    // Etapa que avançou conta como progresso e zera a sequência (Regra 3). A
    // sequência só é gravada aqui, no fim do turno sem erro (Regra 4); o
    // incremento é atômico no banco.
    const stepAdvanced = agentState.funnelStep !== conversation.funnelStep;
    updateData.badStreak = !isBadMessage || stepAdvanced ? 0 : { increment: 1 };

    // O contador de turnos sem avanço olha só a etapa, não a mensagem. Turno em
    // que o Pinecone falhou não soma nem zera (Regra 3). Vai no mesmo update
    // da sequência, só no fim do turno sem erro (Regra 4), com incremento
    // atômico no banco.
    if (!agentState.pineconeFailed) {
      updateData.noProgressTurns = stepAdvanced ? 0 : { increment: 1 };
    }

    if (agentState.funnelStep === FunnelStep.qualified) {
      updateData.status = Status.qualified;
      updateData.finishedAt = new Date();
    } else if (agentState.funnelStep === FunnelStep.rejected) {
      updateData.status = Status.rejected;
      updateData.finishedAt = new Date();
    }

    await this.conversationService.updateConversation(phoneNumber, updateData);

    if (agentState.response) {
      await this.conversationService.createMessage(
        conversation.id,
        "assistant",
        agentState.response,
      );
    }

    const updatedConversation =
      await this.conversationService.findOrCreateConversation(phoneNumber);

    return {
      type: "text",
      content: agentState.response || "Desculpe, ocorreu um erro.",
      conversation: {
        phoneNumber: updatedConversation.phoneNumber,
        status: updatedConversation.status,
        funnelStep: updatedConversation.funnelStep,
        variables: {
          name: updatedConversation.name || undefined,
          age: updatedConversation.age ?? undefined,
          purchaseReason: updatedConversation.purchaseReason || undefined,
        },
      },
    };
  }

  /**
   * Encerramento por abuso (Regra 5). Decidido pelo código, o agente não é
   * chamado e o turno faz 0 chamadas ao LLM; em `no_progress` o agente fez só a
   * análise (1 chamada). A resposta é montada com a conversa lida no início do
   * turno, porque telefone, etapa e variáveis não mudam aqui.
   */
  private async closeForAbuse(
    conversation: Conversation,
    rule: AbuseRule,
    streak: number,
    options?: ProcessMessageOptions,
    turns?: number,
  ) {
    const finishedAt = new Date();
    // `turns` só existe no encerramento `no_progress`: o decidido pelo código
    // (F02) não passa o 5º argumento e o contador de turnos não muda.
    const closed =
      turns === undefined
        ? await this.conversationService.closeForAbuse(
            conversation.id,
            streak,
            finishedAt,
            ABUSE_FAREWELL_MESSAGE,
          )
        : await this.conversationService.closeForAbuse(
            conversation.id,
            streak,
            finishedAt,
            ABUSE_FAREWELL_MESSAGE,
            turns,
          );
    // Outra requisição simultânea já encerrou a conversa: nada foi gravado e
    // não há segundo log nem segundo evento.
    if (!closed) {
      throw new ConflictException(MSG_CONVERSATION_FINISHED);
    }

    const event: AbuseClosedEvent = {
      conversationId: conversation.id,
      finishedAt,
      funnelStep: conversation.funnelStep,
      rule,
      streak,
      ...(turns === undefined ? {} : { turns }),
    };
    // Só id, etapa, regra e tamanho da sequência: nunca o conteúdo (Regra 9).
    // A transação já confirmou o encerramento, então uma falha do destino do
    // log não pode virar 500 com a conversa já `abuse` no banco.
    if (!writeLog(() => console.warn(abuseClosureLogLine(event)))) {
      writeLog(() =>
        console.error(
          `Falha ao registrar o encerramento por abuso conversationId=${conversation.id}`,
        ),
      );
    }

    // Um erro do ouvinte não desfaz o encerramento nem muda a resposta.
    try {
      await options?.onAbuseClosed?.(event);
    } catch {
      writeLog(() =>
        console.error(
          `Falha no ouvinte do encerramento por abuso conversationId=${conversation.id}`,
        ),
      );
    }

    return {
      type: "text",
      content: ABUSE_FAREWELL_MESSAGE,
      conversation: {
        phoneNumber: conversation.phoneNumber,
        status: Status.abuse,
        funnelStep: conversation.funnelStep,
        variables: {
          name: conversation.name || undefined,
          age: conversation.age ?? undefined,
          purchaseReason: conversation.purchaseReason || undefined,
        },
      },
    };
  }

  async getStatus(phoneNumber: string) {
    return this.conversationService.getConversationStatus(phoneNumber);
  }
}
