import { ConversationState } from "../../state/conversation-state";
import { RagService } from "../../../services/rag.service";
import { isProviderError } from "../../../core/provider-errors";

export const RAG_UNAVAILABLE_MESSAGE =
  "Recebi seu motivo, obrigada! Tive um problema técnico para analisá-lo agora. " +
  "Pode me mandar uma nova mensagem em instantes para eu tentar de novo?";

export async function queryPineconeNode(
  state: ConversationState,
  ragService: RagService,
): Promise<Partial<ConversationState>> {
  if (
    !state.weightLossReason ||
    state.funnelStep !== "collect_weight_loss_reason"
  ) {
    return {};
  }

  try {
    const isQualified = await ragService.isQualified(state.weightLossReason);
    return { qualified: isQualified };
  } catch (error) {
    if (isProviderError(error)) {
      throw error;
    }
    // Falha técnica não é rejeição: deixa `qualified` em aberto e mantém o
    // motivo salvo, para a próxima mensagem do usuário tentar a análise de novo.
    console.error("Error querying Pinecone:", error);
    return { qualified: null, response: RAG_UNAVAILABLE_MESSAGE };
  }
}
