import {
  analyzeMessageNode,
  PURCHASE_REASON_RULES,
} from "./analyze-message.node";
import { ConversationState } from "../../state/conversation-state";
import { FunnelStep } from "@prisma/client";
import { ChatOpenAI } from "@langchain/openai";

jest.mock("@langchain/openai");

describe("analyzeMessageNode", () => {
  const originalEnv = process.env;
  let mockLLM: jest.Mocked<ChatOpenAI>;

  beforeEach(() => {
    jest.resetModules();
    process.env = {
      ...originalEnv,
      OPENAI_API_KEY: "sk-test",
      OPENAI_MODEL: "gpt-4o-mini",
    };

    mockLLM = {
      invoke: jest.fn(),
    } as any;

    (ChatOpenAI as unknown as jest.Mock).mockImplementation(() => mockLLM);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("should extract name from message", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Meu nome é Maria Silva" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = {
      content: '{"name": "Maria Silva", "age": null, "purchaseReason": null}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.name).toBe("Maria Silva");
    expect(mockLLM.invoke).toHaveBeenCalled();
  });

  it("should extract the age computed from a birth date", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Nasci em 15/03/1990" }],
      name: "Maria",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };

    const mockResponse = {
      content: '{"name": null, "age": 36, "purchaseReason": null}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.age).toBe(36);
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("calcule a idade considerando que hoje é");
  });

  it.each([
    ["35", 35],
    [0, null],
    [150, null],
    [35.5, null],
    ["trinta", null],
  ])("should parse age %p as %p", async (raw, expected) => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Tenho 35 anos" }],
      name: "Maria",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue({
      content: JSON.stringify({ name: null, age: raw, purchaseReason: null }),
    } as any);

    const result = await analyzeMessageNode(state);

    expect(result.age).toBe(expected);
  });

  it("should extract weight loss reason from message", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        {
          role: "user",
          content: "Quero sair do aluguel e ter minha casa própria",
        },
      ],
      name: "Maria",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    const mockResponse = {
      content:
        '{"name": null, "age": null, "purchaseReason": "Quero sair do aluguel e ter minha casa própria"}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.purchaseReason).toBe(
      "Quero sair do aluguel e ter minha casa própria",
    );
  });

  it("should preserve existing values when not extracted", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Olá" }],
      name: "Maria",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    const mockResponse = {
      content: '{"name": null, "age": null, "purchaseReason": null}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.name).toBe("Maria");
    expect(result.age).toBe(35);
  });

  it("should parse JSON from response string", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Meu nome é João" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse =
      'Here is the JSON: {"name": "João", "age": null, "purchaseReason": null}';
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.name).toBe("João");
  });

  it("should handle string response directly", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Meu nome é Pedro" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse =
      '{"name": "Pedro", "age": null, "purchaseReason": null}';
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.name).toBe("Pedro");
  });

  it("should handle response with content property", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Meu nome é Ana" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = {
      content: '{"name": "Ana", "age": null, "purchaseReason": null}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await analyzeMessageNode(state);

    expect(result.name).toBe("Ana");
  });

  it("should return empty object on error", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Test" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    jest.spyOn(mockLLM, "invoke").mockRejectedValue(new Error("API Error"));
    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();

    const result = await analyzeMessageNode(state);

    expect(result).toEqual({});
    // Só campos seguros: a mensagem do erro ("API Error") não vai para o log.
    expect(consoleErrorSpy.mock.calls).toEqual([
      ["Falha na análise da mensagem name=Error status=- code=- type=-"],
    ]);
    consoleErrorSpy.mockRestore();
  });

  it("should return empty object when JSON parsing fails", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Test" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = "Invalid JSON response";
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);
    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();

    const result = await analyzeMessageNode(state);

    expect(result).toEqual({});
    consoleErrorSpy.mockRestore();
  });

  it("should include conversation context in prompt", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        { role: "assistant", content: "Olá! Qual é o seu nome?" },
        { role: "user", content: "Meu nome é Carlos" },
      ],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = {
      content: '{"name": "Carlos", "age": null, "purchaseReason": null}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    await analyzeMessageNode(state);

    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("Meu nome é Carlos");
    expect(callArgs).toContain("assistant: Olá! Qual é o seu nome?");
  });

  it("should include current state in prompt", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Test" }],
      name: "Maria",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    const mockResponse = {
      content: '{"name": null, "age": null, "purchaseReason": null}',
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    await analyzeMessageNode(state);

    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("Maria");
    expect(callArgs).toContain("Idade: 35");
    expect(callArgs).toContain("Etapa do funil");
  });

  it("should rethrow provider quota errors", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Maria" }],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };
    jest
      .spyOn(mockLLM, "invoke")
      .mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));

    await expect(analyzeMessageNode(state)).rejects.toMatchObject({
      status: 429,
    });
  });

  it("should keep a vague reason so the RAG decides, not the model", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Só estou pesquisando preços" }],
      name: "Ana",
      age: 30,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue({
      content:
        '{"name": null, "age": null, "purchaseReason": "Só estou pesquisando preços"}',
    } as any);

    const result = await analyzeMessageNode(state);

    expect(result.purchaseReason).toBe("Só estou pesquisando preços");
    const prompt = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(prompt).toContain(PURCHASE_REASON_RULES);
    expect(PURCHASE_REASON_RULES).toContain("Não avalie se o motivo é bom");
    expect(PURCHASE_REASON_RULES).toContain("sem reescrever");
  });
});
