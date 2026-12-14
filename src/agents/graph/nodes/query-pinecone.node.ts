import { ConversationState } from "../../state/conversation-state";
import { RagService } from "../../../services/rag.service";
import { isProviderError, logFailure } from "../../../core/provider-errors";

export const RAG_UNAVAILABLE_MESSAGE =
  "Recebi seu motivo, obrigada! Tive um problema técnico para analisá-lo agora. " +
  "Pode me mandar uma nova mensagem em instantes para eu tentar de novo?";

export async function queryPineconeNode(
  state: ConversationState,
  ragService: RagService,
): Promise<Partial<ConversationState>> {
  if (!state.purchaseReason || state.funnelStep !== "collect_purchase_reason") {
    return {};
  }

  try {
    const isQualified = await ragService.isQualified(state.purchaseReason);
    return { qualified: isQualified };
  } catch (error) {
    if (isProviderError(error)) {
      throw error;
    }
    // Falha técnica não é rejeição: deixa `qualified` em aberto e mantém o
    // motivo salvo, para a próxima mensagem do usuário tentar a análise de novo.
    logFailure("Falha na consulta ao Pinecone", error);
    // `pineconeFailed` avisa o serviço de que o contador de turnos sem avanço
    // não soma nem zera neste turno (Regra 3).
    return {
      qualified: null,
      response: RAG_UNAVAILABLE_MESSAGE,
      pineconeFailed: true,
    };
  }
}
