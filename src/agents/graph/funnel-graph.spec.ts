import { FunnelStep } from "@prisma/client";
import { createFunnelGraph } from "./funnel-graph";
import { RAG_UNAVAILABLE_MESSAGE } from "./nodes/query-pinecone.node";
import { RagService } from "../../services/rag.service";
import { ConversationState } from "../state/conversation-state";

const mockInvoke = jest.fn();

jest.mock("../../core/llm-config", () => ({
  createChatModel: () => ({ invoke: mockInvoke }),
}));

describe("createFunnelGraph", () => {
  const reason = "Preciso fazer cirurgia e o médico exigiu perder peso";

  // Lead que acabou de informar o motivo: dispara a consulta ao RAG.
  const stateWithReason: ConversationState = {
    phoneNumber: "5511999999999",
    messages: [{ role: "user", content: reason }],
    name: "Maria",
    birthDate: "1990-03-15",
    weightLossReason: null,
    qualified: null,
    funnelStep: FunnelStep.collect_weight_loss_reason,
  };

  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (prompt: string) =>
      prompt.includes("Retorne APENAS um objeto JSON")
        ? JSON.stringify({
            name: null,
            birthDate: null,
            weightLossReason: reason,
          })
        : "resposta gerada",
    );
  });

  it("qualifies the lead when the RAG approves the reason", async () => {
    const ragService = {
      isQualified: jest.fn().mockResolvedValue(true),
    } as unknown as RagService;

    const result = await createFunnelGraph(ragService).invoke(stateWithReason);

    expect(result.funnelStep).toBe(FunnelStep.qualified);
    expect(result.qualified).toBe(true);
    expect(result.response).toBe("resposta gerada");
  });

  it("ends the turn without rejecting or looping when the RAG fails", async () => {
    const ragService = {
      isQualified: jest.fn().mockRejectedValue(new Error("dimension mismatch")),
    } as unknown as RagService;
    jest.spyOn(console, "error").mockImplementation();

    const result = await createFunnelGraph(ragService).invoke(stateWithReason);

    expect(ragService.isQualified).toHaveBeenCalledTimes(1);
    expect(result.qualified).toBeNull();
    expect(result.funnelStep).toBe(FunnelStep.collect_weight_loss_reason);
    expect(result.weightLossReason).toBe(reason);
    expect(result.response).toBe(RAG_UNAVAILABLE_MESSAGE);
  });
});
