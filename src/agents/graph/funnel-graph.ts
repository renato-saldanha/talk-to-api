import { StateGraph, END, START } from "@langchain/langgraph";
import { ConversationState } from "../state/conversation-state";
import { analyzeMessageNode } from "./nodes/analyze-message.node";
import { detectStepNode } from "./nodes/detect-step.node";
import { validateResponseNode } from "./nodes/validate-response.node";
import {
  abuseCloseNode,
  shouldCloseForNoProgress,
} from "./nodes/abuse-close.node";
import { queryPineconeNode } from "./nodes/query-pinecone.node";
import { generateResponseNode } from "./nodes/generate-response.node";
import { RagService } from "../../services/rag.service";

export function createFunnelGraph(ragService: RagService) {
  const workflow = new StateGraph<ConversationState>({
    channels: {
      phoneNumber: {
        reducer: (x: string, y: string) => y ?? x,
        default: () => "",
      },
      messages: {
        reducer: (x: Array<any>, y: Array<any>) => y ?? x,
        default: () => [],
      },
      name: {
        reducer: (x: string | null, y: string | null) => y ?? x,
        default: () => null,
      },
      age: {
        reducer: (x: number | null, y: number | null) => y ?? x,
        default: () => null,
      },
      purchaseReason: {
        reducer: (x: string | null, y: string | null) => y ?? x,
        default: () => null,
      },
      qualified: {
        reducer: (x: boolean | null, y: boolean | null) => y ?? x,
        default: () => null,
      },
      funnelStep: {
        reducer: (x: any, y: any) => y ?? x,
        default: () => "collect_name" as any,
      },
      response: {
        reducer: (x: string | undefined, y: string | undefined) => y ?? x,
        default: () => undefined,
      },
      turnStartStep: {
        reducer: (x: any, y: any) => y ?? x,
        default: () => undefined,
      },
      noProgressTurns: {
        reducer: (x: number | undefined, y: number | undefined) => y ?? x,
        default: () => undefined,
      },
      noProgressLimit: {
        reducer: (x: number | undefined, y: number | undefined) => y ?? x,
        default: () => undefined,
      },
      closureRule: {
        reducer: (x: string | null, y: string | null) => y ?? x,
        default: () => null,
      },
      pineconeFailed: {
        reducer: (x: boolean, y: boolean) => y ?? x,
        default: () => false,
      },
    },
  } as any);

  workflow.addNode("analyze", async (state: ConversationState) => {
    const result = await analyzeMessageNode(state);
    return { ...state, ...result };
  });

  workflow.addNode("detect", (state: ConversationState) => {
    const result = detectStepNode(state);
    return { ...state, ...result };
  });

  workflow.addNode("validate", (state: ConversationState) => {
    const result = validateResponseNode(state);
    return { ...state, ...result };
  });

  workflow.addNode("queryPinecone", async (state: ConversationState) => {
    const result = await queryPineconeNode(state, ragService);
    return { ...state, ...result };
  });

  workflow.addNode("abuseClose", (state: ConversationState) => {
    const result = abuseCloseNode();
    return { ...state, ...result };
  });

  workflow.addNode("generate", async (state: ConversationState) => {
    const result = await generateResponseNode(state);
    return { ...state, ...result };
  });

  (workflow as any).addEdge(START, "analyze");
  (workflow as any).addEdge("analyze", "detect");
  (workflow as any).addEdge("detect", "validate");

  (workflow as any).addConditionalEdges(
    "validate",
    (state: ConversationState) => {
      if (
        state.funnelStep === "collect_purchase_reason" &&
        state.purchaseReason
      ) {
        return "queryPinecone";
      }
      // O Pinecone vem antes do contador: turno que vai a ele nunca é
      // encerrado por turnos sem avanço (Regra 3).
      if (shouldCloseForNoProgress(state)) {
        return "abuseClose";
      }
      return "generate";
    },
  );

  // Sem decisão do RAG (falha técnica), encerra o turno com o aviso do nó.
  // Voltar para "detect" com `qualified` nulo faria validate -> queryPinecone em loop.
  (workflow as any).addConditionalEdges(
    "queryPinecone",
    (state: ConversationState) =>
      state.qualified === null || state.qualified === undefined
        ? END
        : "detect",
  );
  (workflow as any).addEdge("abuseClose", END);
  (workflow as any).addEdge("generate", END);

  return (workflow as any).compile();
}
