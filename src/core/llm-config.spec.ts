import { ChatOpenAI, OpenAIEmbeddings } from "@langchain/openai";
import {
  createChatModel,
  createEmbeddings,
  getEmbeddingDimensions,
  getLlmApiKey,
  resolveTemperature,
  unwrapListErrorBodies,
} from "./llm-config";

jest.mock("@langchain/openai");

describe("llm-config", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, OPENAI_API_KEY: "key" };
    delete process.env.LLM_API_KEY;
    delete process.env.OPENAI_BASE_URL;
    delete process.env.LLM_BASE_URL;
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENAI_EMBEDDING_MODEL;
    delete process.env.EMBEDDING_DIMENSIONS;
    delete process.env.OPENAI_TEMPERATURE;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("prefers LLM_API_KEY and falls back to OPENAI_API_KEY", () => {
    expect(getLlmApiKey()).toBe("key");

    process.env.LLM_API_KEY = "llm-key";
    expect(getLlmApiKey()).toBe("llm-key");
  });

  it("nao envia penalidades quando usa um provedor compativel", () => {
    process.env.OPENAI_BASE_URL = "https://exemplo.test/v1/";
    const model: any = createChatModel(0.7);

    expect(model.frequencyPenalty).toBeUndefined();
    expect(model.presencePenalty).toBeUndefined();
  });

  it.each([
    [undefined, 0.7],
    ["  ", 0.7],
    ["1", 1],
    ["0", 0],
    ["abc", 0.7],
  ])("OPENAI_TEMPERATURE=%p resolves to %p", (raw, expected) => {
    if (raw !== undefined) process.env.OPENAI_TEMPERATURE = raw;
    expect(resolveTemperature(0.7)).toBe(expected);
  });

  it("applies OPENAI_TEMPERATURE to the chat model", () => {
    process.env.OPENAI_MODEL = "gpt-6-luna";
    process.env.OPENAI_TEMPERATURE = "1";

    createChatModel(0.7);

    expect(ChatOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({ modelName: "gpt-6-luna", temperature: 1 }),
    );
  });

  it("keeps OpenAI defaults", () => {
    createChatModel(0.7);
    createEmbeddings();

    expect(ChatOpenAI).toHaveBeenCalledWith({
      openAIApiKey: "key",
      modelName: "gpt-4o-mini",
      temperature: 0.7,
      maxRetries: 1,
      configuration: undefined,
    });
    expect(OpenAIEmbeddings).toHaveBeenCalledWith({
      openAIApiKey: "key",
      modelName: "text-embedding-3-small",
      maxRetries: 1,
      dimensions: undefined,
      configuration: undefined,
    });
    expect(getEmbeddingDimensions()).toBe(1536);
  });

  it("uses base URL, models and dimensions from the environment", () => {
    process.env.OPENAI_BASE_URL =
      "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.OPENAI_MODEL = "gemini-3.5-flash-lite";
    process.env.OPENAI_EMBEDDING_MODEL = "gemini-embedding-001";
    process.env.EMBEDDING_DIMENSIONS = "768";

    createChatModel(0.8);
    createEmbeddings();

    expect(ChatOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({
        modelName: "gemini-3.5-flash-lite",
        temperature: 0.8,
        configuration: {
          baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
          fetch: expect.any(Function),
        },
      }),
    );
    expect(OpenAIEmbeddings).toHaveBeenCalledWith(
      expect.objectContaining({
        modelName: "gemini-embedding-001",
        dimensions: 768,
      }),
    );
    expect(getEmbeddingDimensions()).toBe(768);
  });

  it("accepts LLM_BASE_URL as an alias and ignores invalid dimensions", () => {
    process.env.LLM_BASE_URL = "https://example.test/v1";
    process.env.EMBEDDING_DIMENSIONS = "abc";

    createChatModel(0.7);

    expect(ChatOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({
        configuration: {
          baseURL: "https://example.test/v1",
          fetch: expect.any(Function),
        },
      }),
    );
    expect(getEmbeddingDimensions()).toBe(1536);
  });

  describe("unwrapListErrorBodies", () => {
    const respondWith = (response: Response) =>
      unwrapListErrorBodies(jest.fn().mockResolvedValue(response));

    it("turns a Gemini error list into the object the OpenAI SDK reads", async () => {
      const geminiBody =
        '[{"error": {"code": 400, "message": "Please pass a valid API key", "status": "INVALID_ARGUMENT"}}]';
      const fetch = respondWith(
        new Response(geminiBody, {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
      );

      const response = await fetch("https://example.test/v1/chat/completions");

      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(await response.json()).toEqual({
        error: {
          code: 400,
          message: "Please pass a valid API key",
          status: "INVALID_ARGUMENT",
        },
      });
    });

    it("returns successful responses untouched", async () => {
      const ok = new Response('{"choices": []}', { status: 200 });
      expect(await respondWith(ok)("https://example.test")).toBe(ok);
    });

    it.each([
      ['{"error": {"message": "already an object"}}'],
      ["upstream exploded"],
    ])("keeps other error bodies as they came: %s", async (body) => {
      const response = await respondWith(new Response(body, { status: 500 }))(
        "https://example.test",
      );
      expect(response.status).toBe(500);
      expect(await response.text()).toBe(body);
    });
  });
});
