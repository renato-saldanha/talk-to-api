import { FunnelStep } from "@prisma/client";
import { classifyMessage } from "./message-classifier";

// Limite padrão de mensagens ruins seguidas que encerram a conversa
// (PRD §6 F02; regra em .claude/rules/limites-criticos.md).
export const DEFAULT_ABUSE_BAD_STREAK = 3;

// Limite padrão de turnos seguidos sem avanço de etapa que encerram a conversa
// (PRD §6 F07; regra em .claude/rules/limites-criticos.md).
export const DEFAULT_ABUSE_NO_PROGRESS_TURNS = 6;

// Despedida fixa do encerramento (Regra 6): gravada como mensagem do assistente
// e devolvida na resposta, sem passar pelo LLM.
export const ABUSE_FAREWELL_MESSAGE =
  "Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊\n\nQuando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!";

// `gibberish` só é produzida pela F03; o tipo já a inclui para que a F03 reuse
// o mesmo encerramento sem reescrever o fluxo. `no_progress` vem da F07.
export type AbuseRule = "repetition" | "no_text" | "gibberish" | "no_progress";

export interface AbuseClosedEvent {
  conversationId: string;
  finishedAt: Date;
  funnelStep: FunnelStep;
  rule: AbuseRule;
  streak: number;
  // Só no encerramento `no_progress`: o contador de turnos sem avanço gravado.
  turns?: number;
}

/**
 * Lê `ABUSE_BAD_STREAK` a cada chamada. Só inteiro decimal maior ou igual a 1
 * vale; qualquer outro valor (ou a variável ausente) cai no padrão. Não usa
 * `parseInt` porque "2.5" viraria 2, e o PRD manda valor não inteiro cair em 3.
 */
export function getAbuseBadStreakLimit(): number {
  const raw = process.env.ABUSE_BAD_STREAK?.trim();
  if (raw === undefined || !/^\d+$/.test(raw)) {
    return DEFAULT_ABUSE_BAD_STREAK;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1
    ? value
    : DEFAULT_ABUSE_BAD_STREAK;
}

/**
 * Lê `ABUSE_NO_PROGRESS_TURNS` a cada chamada, com a mesma regra de
 * `getAbuseBadStreakLimit`: só inteiro decimal maior ou igual a 1 vale; qualquer
 * outro valor (ou a variável ausente) cai no padrão.
 */
export function getAbuseNoProgressTurnsLimit(): number {
  const raw = process.env.ABUSE_NO_PROGRESS_TURNS?.trim();
  if (raw === undefined || !/^\d+$/.test(raw)) {
    return DEFAULT_ABUSE_NO_PROGRESS_TURNS;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1
    ? value
    : DEFAULT_ABUSE_NO_PROGRESS_TURNS;
}

/**
 * Mensagem anterior do lead usada como referência para `classifyMessage`: a
 * última mensagem `user` anterior à atual que tem letra ou número. Mensagens
 * `no_text` nunca servem de referência porque não têm conteúdo a ser repetido;
 * com a anterior imediata, "35", "😀", "35" zeraria a sequência em vez de contar.
 */
export function previousLeadContent(
  messages: Array<{ id: string; role: string; content: string }>,
  currentMessageId: string | undefined,
): string | null {
  let currentIndex = messages.findIndex((m) => m.id === currentMessageId);
  if (currentIndex === -1) {
    currentIndex = messages.length;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        currentIndex = i;
        break;
      }
    }
  }

  for (let i = currentIndex - 1; i >= 0; i--) {
    const message = messages[i];
    if (
      message.role === "user" &&
      classifyMessage(message.content) !== "no_text"
    ) {
      return message.content;
    }
  }
  return null;
}

/**
 * Linha do `console.warn` do encerramento. Só id, etapa, regra e tamanho da
 * sequência (`turns` no lugar de `streak` em `no_progress`): o conteúdo das
 * mensagens nunca vai para o log (Regra 9).
 */
export function abuseClosureLogLine(event: AbuseClosedEvent): string {
  if (event.rule === "no_progress") {
    return `Conversa encerrada por abuso conversationId=${event.conversationId} funnelStep=${event.funnelStep} rule=${event.rule} turns=${event.turns}`;
  }
  return `Conversa encerrada por abuso conversationId=${event.conversationId} funnelStep=${event.funnelStep} rule=${event.rule} streak=${event.streak}`;
}
