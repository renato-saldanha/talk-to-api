import { ConflictException, GoneException, Injectable } from "@nestjs/common";
import { ConversationService } from "../services/conversation.service";
import { LangGraphAgentService } from "../agents/langgraph-agent.service";
import { Status, FunnelStep } from "@prisma/client";

export const MSG_CONVERSATION_EXPIRED =
  "Esta conversa expirou por inatividade e não aceita novas mensagens.";
export const MSG_CONVERSATION_FINISHED =
  "Esta conversa já foi encerrada e não aceita novas mensagens.";

@Injectable()
export class ConversationsService {
  constructor(
    private readonly conversationService: ConversationService,
    private readonly langGraphAgent: LangGraphAgentService,
  ) {}

  async processMessage(phoneNumber: string, content: string) {
    const conversation =
      await this.conversationService.findOrCreateConversation(phoneNumber);

    // Estado da conversa, não falha do servidor: 410 e 409 chegam ao cliente
    // como estão, porque o controller repassa qualquer HttpException.
    if (conversation.status === Status.expired) {
      throw new GoneException(MSG_CONVERSATION_EXPIRED);
    }

    if (
      conversation.status === Status.qualified ||
      conversation.status === Status.rejected
    ) {
      throw new ConflictException(MSG_CONVERSATION_FINISHED);
    }

    await this.conversationService.createMessage(
      conversation.id,
      "user",
      content,
    );

    const messages = await this.conversationService.getMessages(
      conversation.id,
    );

    const messageHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const agentState = await this.langGraphAgent.processMessage(
      phoneNumber,
      messageHistory,
      {
        name: conversation.name,
        age: conversation.age,
        purchaseReason: conversation.purchaseReason,
        qualified: conversation.qualified,
        funnelStep: conversation.funnelStep,
      },
    );

    const updateData: any = {
      name: agentState.name,
      age: agentState.age ?? undefined,
      purchaseReason: agentState.purchaseReason,
      qualified: agentState.qualified,
      funnelStep: agentState.funnelStep,
    };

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

  async getStatus(phoneNumber: string) {
    return this.conversationService.getConversationStatus(phoneNumber);
  }
}
