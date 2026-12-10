import { Injectable } from "@nestjs/common";
import { ConversationState } from "./state/conversation-state";
import { createFunnelGraph } from "./graph/funnel-graph";
import { RagService } from "../services/rag.service";
import { FunnelStep } from "@prisma/client";

@Injectable()
export class LangGraphAgentService {
  private graph: ReturnType<typeof createFunnelGraph>;

  constructor(private readonly ragService: RagService) {
    this.graph = createFunnelGraph(this.ragService);
  }

  async processMessage(
    phoneNumber: string,
    messages: Array<{ role: string; content: string }>,
    currentState: {
      name?: string | null;
      age?: number | null;
      purchaseReason?: string | null;
      qualified?: boolean | null;
      funnelStep: FunnelStep;
      // Ausentes, o grafo nunca encerra por turnos sem avanço (F07).
      noProgressTurns?: number;
      noProgressLimit?: number;
    },
  ): Promise<ConversationState> {
    const initialState: ConversationState = {
      phoneNumber,
      messages,
      name: currentState.name || null,
      age: currentState.age ?? null,
      purchaseReason: currentState.purchaseReason || null,
      qualified: currentState.qualified || null,
      funnelStep: currentState.funnelStep,
      turnStartStep: currentState.funnelStep,
      noProgressTurns: currentState.noProgressTurns,
      noProgressLimit: currentState.noProgressLimit,
    };

    const result = await this.graph.invoke(initialState);

    return {
      phoneNumber: result.phoneNumber || phoneNumber,
      messages: result.messages || messages,
      name: result.name ?? currentState.name ?? null,
      age: result.age ?? currentState.age ?? null,
      purchaseReason:
        result.purchaseReason ?? currentState.purchaseReason ?? null,
      qualified: result.qualified ?? currentState.qualified ?? null,
      funnelStep: result.funnelStep || currentState.funnelStep,
      response: result.response,
      closureRule: result.closureRule ?? null,
      pineconeFailed: result.pineconeFailed ?? false,
    };
  }
}
