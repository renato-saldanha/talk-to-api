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
  const reason = "Quero sair do aluguel e ter minha casa própria";

  // Lead que acabou de informar o motivo: dispara a consulta ao RAG.
  const stateWithReason: ConversationState = {
    phoneNumber: "5511999999999",
    messages: [{ role: "user", content: reason }],
    name: "Maria",
    age: 35,
    purchaseReason: null,
    qualified: null,
    funnelStep: FunnelStep.collect_purchase_reason,
  };

  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockImplementation(async (prompt: string) =>
      prompt.includes("Retorne APENAS um objeto JSON")
        ? JSON.stringify({
            name: null,
            age: null,
            purchaseReason: reason,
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
    expect(result.funnelStep).toBe(FunnelStep.collect_purchase_reason);
    expect(result.purchaseReason).toBe(reason);
    expect(result.response).toBe(RAG_UNAVAILABLE_MESSAGE);
  });

  describe("encerramento por turnos sem avanço (F07)", () => {
    const ANALYSIS_MARK = "Retorne APENAS um objeto JSON";
    const nulls = { name: null, age: null, purchaseReason: null };

    const generationCalls = () =>
      mockInvoke.mock.calls.filter(
        ([prompt]) => !String(prompt).includes(ANALYSIS_MARK),
      ).length;
    const analysisCalls = () =>
      mockInvoke.mock.calls.filter(([prompt]) =>
        String(prompt).includes(ANALYSIS_MARK),
      ).length;

    const turn = (
      content: string,
      overrides: Partial<ConversationState> = {},
    ): ConversationState => ({
      phoneNumber: "5511900000000",
      messages: [{ role: "user", content }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
      turnStartStep: FunnelStep.collect_name,
      noProgressTurns: 5,
      noProgressLimit: 6,
      ...overrides,
    });

    const unusedRag = {
      isQualified: jest.fn().mockRejectedValue(new Error("não deveria")),
    } as unknown as RagService;

    beforeEach(() => {
      (unusedRag.isQualified as jest.Mock).mockClear();
      mockInvoke.mockImplementation(async (prompt: string) =>
        String(prompt).includes(ANALYSIS_MARK)
          ? JSON.stringify(nulls)
          : "resposta gerada",
      );
    });

    it("termina sem gerar no 6º turno sem avanço", async () => {
      const result = await createFunnelGraph(unusedRag).invoke(turn("oi"));

      expect(result.closureRule).toBe("no_progress");
      expect(analysisCalls()).toBe(1);
      expect(generationCalls()).toBe(0);
      expect(result.response).toBeFalsy();
    });

    it("gera a resposta abaixo do limite", async () => {
      const result = await createFunnelGraph(unusedRag).invoke(
        turn("oi", { noProgressTurns: 4 }),
      );

      expect(result.closureRule ?? null).toBeNull();
      expect(analysisCalls()).toBe(1);
      expect(generationCalls()).toBe(1);
      expect(result.response).toBe("resposta gerada");
    });

    it("gera a resposta quando a etapa avançou, mesmo com o contador no limite", async () => {
      mockInvoke.mockImplementation(async (prompt: string) =>
        String(prompt).includes(ANALYSIS_MARK)
          ? JSON.stringify({ ...nulls, name: "Renato" })
          : "resposta gerada",
      );

      const result = await createFunnelGraph(unusedRag).invoke(turn("Renato"));

      expect(result.funnelStep).toBe(FunnelStep.collect_age);
      expect(result.closureRule ?? null).toBeNull();
      expect(generationCalls()).toBe(1);
    });

    it("nunca encerra sem limite", async () => {
      const result = await createFunnelGraph(unusedRag).invoke(
        turn("oi", { noProgressLimit: undefined }),
      );

      expect(result.closureRule ?? null).toBeNull();
      expect(generationCalls()).toBe(1);
    });

    it("encerra por análise sem JSON no turno que alcança o limite", async () => {
      mockInvoke.mockImplementation(async (prompt: string) =>
        String(prompt).includes(ANALYSIS_MARK) ? "isso não é JSON" : "gerada",
      );

      const result = await createFunnelGraph(unusedRag).invoke(turn("oi"));

      expect(result.closureRule).toBe("no_progress");
      expect(generationCalls()).toBe(0);
    });

    it("vai ao Pinecone antes de testar o contador", async () => {
      const ragService = {
        isQualified: jest.fn().mockRejectedValue(new Error("pinecone fora")),
      } as unknown as RagService;
      jest.spyOn(console, "error").mockImplementation();

      const result = await createFunnelGraph(ragService).invoke(
        turn("oi", {
          name: "Maria",
          age: 35,
          purchaseReason: reason,
          funnelStep: FunnelStep.collect_purchase_reason,
          turnStartStep: FunnelStep.collect_purchase_reason,
        }),
      );

      expect(ragService.isQualified).toHaveBeenCalledTimes(1);
      expect(result.closureRule ?? null).toBeNull();
      expect(result.pineconeFailed).toBe(true);
      expect(result.response).toBe(RAG_UNAVAILABLE_MESSAGE);
      expect(generationCalls()).toBe(0);
    });

    it("não marca pineconeFailed quando a consulta funciona", async () => {
      const ragService = {
        isQualified: jest.fn().mockResolvedValue(true),
      } as unknown as RagService;
      mockInvoke.mockImplementation(async (prompt: string) =>
        String(prompt).includes(ANALYSIS_MARK)
          ? JSON.stringify({ ...nulls, purchaseReason: reason })
          : "resposta gerada",
      );

      const result = await createFunnelGraph(ragService).invoke(
        turn(reason, {
          name: "Maria",
          age: 35,
          funnelStep: FunnelStep.collect_purchase_reason,
          turnStartStep: FunnelStep.collect_purchase_reason,
        }),
      );

      expect(result.funnelStep).toBe(FunnelStep.qualified);
      expect(result.closureRule ?? null).toBeNull();
      expect(result.pineconeFailed ?? false).toBe(false);
    });
  });
});
