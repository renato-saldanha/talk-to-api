import { ConversationState } from "../../state/conversation-state";

/**
 * Decide, depois da validação, se o turno encerra por turnos sem avanço
 * (Regra 3): a etapa não mudou desde o início do turno e o contador + 1
 * alcança o limite. Sem limite ou sem etapa inicial (chamadores antigos), nunca
 * encerra. O roteamento testa o Pinecone antes deste ponto.
 */
export function shouldCloseForNoProgress(state: ConversationState): boolean {
  // O canal do grafo devolve `null` (não `undefined`) para entrada ausente.
  if (typeof state.noProgressLimit !== "number" || !state.turnStartStep) {
    return false;
  }
  return (
    state.funnelStep === state.turnStartStep &&
    (state.noProgressTurns ?? 0) + 1 >= state.noProgressLimit
  );
}

/**
 * Ponto de encerramento do grafo: só devolve a decisão. Quem grava o
 * encerramento é o serviço, que não chama a geração de resposta (Regra 5).
 */
export function abuseCloseNode(): Partial<ConversationState> {
  return { closureRule: "no_progress" };
}
