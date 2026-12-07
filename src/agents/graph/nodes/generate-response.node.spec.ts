import { generateResponseNode } from "./generate-response.node";
import { ConversationState } from "../../state/conversation-state";
import { FunnelStep } from "@prisma/client";
import { ChatOpenAI } from "@langchain/openai";

jest.mock("@langchain/openai");

describe("generateResponseNode", () => {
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

  it("should generate response for collect_name step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = "Olá! Qual é o seu nome?";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Olá! Qual é o seu nome?");
    expect(mockLLM.invoke).toHaveBeenCalled();
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("boas-vindas");
  });

  it("should generate response for collect_age step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        { role: "assistant", content: "Olá! Qual é o seu nome?" },
        { role: "user", content: "Maria" },
      ],
      name: "Maria",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };

    const mockResponse = "Prazer, Maria! Quantos anos você tem?";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Prazer, Maria! Quantos anos você tem?");
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("O nome do lead é");
    expect(callArgs).toContain("Maria");
  });

  it("should generate response for collect_purchase_reason step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        { role: "assistant", content: "Quantos anos você tem?" },
        { role: "user", content: "35" },
      ],
      name: "Maria",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    const mockResponse =
      "Qual é o principal motivo para você querer comprar um imóvel?";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe(
      "Qual é o principal motivo para você querer comprar um imóvel?",
    );
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("Maria");
    expect(callArgs).toContain("tem 35 anos");
  });

  it("should generate response for qualified step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Quero sair do aluguel" }],
      name: "Maria",
      age: 35,
      purchaseReason: "Quero sair do aluguel e ter minha casa própria",
      qualified: true,
      funnelStep: FunnelStep.qualified,
    };

    const mockResponse =
      "Que ótimo objetivo! Vamos agendar uma simulação gratuita com um especialista?";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe(
      "Que ótimo objetivo! Vamos agendar uma simulação gratuita com um especialista?",
    );
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("qualificado");
    expect(callArgs).toContain("Maria");
    expect(callArgs).toContain(
      "Quero sair do aluguel e ter minha casa própria",
    );
  });

  it("should generate response for rejected step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        {
          role: "user",
          content: "Só estou pesquisando preços por curiosidade",
        },
      ],
      name: "Maria",
      age: 35,
      purchaseReason: "Só estou pesquisando preços por curiosidade",
      qualified: false,
      funnelStep: FunnelStep.rejected,
    };

    const mockResponse =
      "Obrigada pelo interesse. Infelizmente não podemos ajudá-la no momento.";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe(
      "Obrigada pelo interesse. Infelizmente não podemos ajudá-la no momento.",
    );
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("não atende aos critérios");
  });

  it("should handle string response directly", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = "Hello";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Hello");
  });

  it("should handle response with content property", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = { content: "Hello from content" };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Hello from content");
  });

  it("should handle response with toString method", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = { toString: () => "Hello from toString" };
    jest.spyOn(mockLLM, "invoke").mockResolvedValue(mockResponse as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Hello from toString");
  });

  it("should return error message on API error", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    jest.spyOn(mockLLM, "invoke").mockRejectedValue(new Error("API Error"));
    const consoleErrorSpy = jest.spyOn(console, "error").mockImplementation();

    const result = await generateResponseNode(state);

    expect(result.response).toBe(
      "Desculpe, ocorreu um erro. Por favor, tente novamente.",
    );
    // Só campos seguros: a mensagem do erro ("API Error") não vai para o log.
    expect(consoleErrorSpy.mock.calls).toEqual([
      ["Falha na geração da resposta name=Error status=- code=- type=-"],
    ]);
    consoleErrorSpy.mockRestore();
  });

  it("should trim response content", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    const mockResponse = "  Hello  ";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Hello");
  });

  it("should include conversation history in prompt for qualified step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        { role: "assistant", content: "Olá!" },
        { role: "user", content: "Olá" },
      ],
      name: "Maria",
      age: 35,
      purchaseReason: "Sair do aluguel",
      qualified: true,
      funnelStep: FunnelStep.qualified,
    };

    const mockResponse = "Response";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    await generateResponseNode(state);

    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("assistant: Olá!");
    expect(callArgs).toContain("user: Olá");
  });

  it("should give collect steps the history so the bot can react to the user", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [
        { role: "user", content: "Renato, o que você faz?" },
        {
          role: "assistant",
          content: "Prazer, Renato! Quantos anos você tem?",
        },
        { role: "user", content: "35 anos, não respondeu minha pergunta" },
      ],
      name: "Renato",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
    };

    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: "Response" } as any);

    await generateResponseNode(state);

    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("user: Renato, o que você faz?");
    expect(callArgs).toContain("user: 35 anos, não respondeu minha pergunta");
    expect(callArgs).toContain("fez uma pergunta");
    expect(callArgs).toContain("Não repita cumprimentos");
  });

  it("should use default prompt for unknown funnel step", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: "unknown" as FunnelStep,
    };

    const mockResponse = "Default response";
    jest
      .spyOn(mockLLM, "invoke")
      .mockResolvedValue({ content: mockResponse } as any);

    const result = await generateResponseNode(state);

    expect(result.response).toBe("Default response");
    const callArgs = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
    expect(callArgs).toContain("Continue a conversa");
  });

  it("should rethrow provider auth errors", async () => {
    const state: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };
    jest
      .spyOn(mockLLM, "invoke")
      .mockRejectedValue(Object.assign(new Error("bad key"), { status: 401 }));

    await expect(generateResponseNode(state)).rejects.toMatchObject({
      status: 401,
    });
  });

  describe("age rule", () => {
    const base: ConversationState = {
      phoneNumber: "5511999999999",
      messages: [{ role: "user", content: "Nasci em 15/03/1990" }],
      name: "Maria",
      age: 36,
      purchaseReason: "Quero sair do aluguel",
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    beforeEach(() => {
      jest.spyOn(mockLLM, "invoke").mockResolvedValue({ content: "ok" } as any);
    });

    it.each([
      FunnelStep.collect_purchase_reason,
      FunnelStep.qualified,
      FunnelStep.rejected,
    ])(
      "tells the model to use the stored age at %s, without recalculating",
      async (funnelStep) => {
        await generateResponseNode({ ...base, funnelStep });

        const prompt = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
        expect(prompt).toContain("use exatamente 36 anos");
        expect(prompt).toContain("não recalcule");
        expect(prompt).toMatch(/hoje é \d{4}-\d{2}-\d{2}/);
      },
    );

    it("leaves the rule out while the age is still unknown", async () => {
      await generateResponseNode({
        ...base,
        age: null,
        funnelStep: FunnelStep.collect_age,
      });

      const prompt = (mockLLM.invoke as jest.Mock).mock.calls[0][0];
      expect(prompt).not.toContain("use exatamente");
    });
  });
});
