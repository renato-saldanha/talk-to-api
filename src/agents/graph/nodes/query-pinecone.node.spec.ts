import {
  queryPineconeNode,
  RAG_UNAVAILABLE_MESSAGE,
} from "./query-pinecone.node";
import { ConversationState } from "../../state/conversation-state";
import { RagService } from "../../../services/rag.service";
import { FunnelStep } from "@prisma/client";

describe("queryPineconeNode", () => {
  let ragService: RagService;

  beforeEach(() => {
    ragService = {
      isQualified: jest.fn(),
    } as any;
  });

  it("should return qualified true when reason is strong", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Quero sair do aluguel",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    jest.spyOn(ragService, "isQualified").mockResolvedValue(true);

    const result = await queryPineconeNode(state, ragService);

    expect(result.qualified).toBe(true);
    expect(ragService.isQualified).toHaveBeenCalledWith(
      "Quero sair do aluguel",
    );
  });

  it("should return qualified false when reason is weak", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Só pesquisando",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    jest.spyOn(ragService, "isQualified").mockResolvedValue(false);

    const result = await queryPineconeNode(state, ragService);

    expect(result.qualified).toBe(false);
  });

  it("should return empty object when not in collect_purchase_reason step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };

    const result = await queryPineconeNode(state, ragService);

    expect(result).toEqual({});
    expect(ragService.isQualified).not.toHaveBeenCalled();
  });

  it("should return empty object when purchaseReason is missing", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    const result = await queryPineconeNode(state, ragService);

    expect(result).toEqual({});
    expect(ragService.isQualified).not.toHaveBeenCalled();
  });

  it("should leave qualified open and warn the user on error", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Quero sair do aluguel",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    jest
      .spyOn(ragService, "isQualified")
      .mockRejectedValue(new Error("Test error"));
    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();

    const result = await queryPineconeNode(state, ragService);

    expect(result.qualified).toBeNull();
    expect(result.response).toBe(RAG_UNAVAILABLE_MESSAGE);
    expect(result.pineconeFailed).toBe(true);
    // Só campos seguros: a mensagem do erro ("Test error") não vai para o log.
    expect(consoleErrorSpy.mock.calls).toEqual([
      ["Falha na consulta ao Pinecone name=Error status=- code=- type=-"],
    ]);
    consoleErrorSpy.mockRestore();
  });

  it("should rethrow provider quota errors", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Quero sair do aluguel",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };
    jest
      .spyOn(ragService, "isQualified")
      .mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));

    await expect(queryPineconeNode(state, ragService)).rejects.toMatchObject({
      status: 429,
    });
  });

  it("does not flag pineconeFailed on a successful query", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Quero sair do aluguel",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };
    jest.spyOn(ragService, "isQualified").mockResolvedValue(true);

    const result = await queryPineconeNode(state, ragService);

    expect(result).toEqual({ qualified: true });
  });
});
