import { ChatOpenAI, OpenAIEmbeddings } from "@langchain/openai";

export const DEFAULT_EMBEDDING_DIMENSIONS = 1536;

function baseConfiguration() {
  const baseURL = process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL;
  return baseURL ? { baseURL } : undefined;
}

export function getLlmApiKey(): string | undefined {
  return process.env.LLM_API_KEY || process.env.OPENAI_API_KEY;
}

export function getEmbeddingDimensions(): number {
  const value = parseInt(process.env.EMBEDDING_DIMENSIONS || "", 10);
  return value > 0 ? value : DEFAULT_EMBEDDING_DIMENSIONS;
}

// OPENAI_TEMPERATURE, quando definida, vale para todos os nós. Modelos de
// raciocínio (ex.: gpt-6-luna) só aceitam 1 e respondem 400 a outro valor.
export function resolveTemperature(fallback: number): number {
  const raw = process.env.OPENAI_TEMPERATURE?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export function createChatModel(defaultTemperature: number): ChatOpenAI {
  const model = new ChatOpenAI({
    openAIApiKey: getLlmApiKey()!,
    modelName: process.env.OPENAI_MODEL || "gpt-4o-mini",
    temperature: resolveTemperature(defaultTemperature),
    maxRetries: 1,
    configuration: baseConfiguration(),
  });

  // O cliente envia penalidades zeradas por padrao; provedores compativeis
  // (ex.: Gemini) recusam esses parametros com 400.
  if (baseConfiguration()) {
    (model as any).frequencyPenalty = undefined;
    (model as any).presencePenalty = undefined;
  }

  return model;
}

export function createEmbeddings(): OpenAIEmbeddings {
  return new OpenAIEmbeddings({
    openAIApiKey: getLlmApiKey()!,
    modelName: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
    maxRetries: 1,
    // So envia "dimensions" quando configurado, mantendo o padrao OpenAI intacto
    dimensions: process.env.EMBEDDING_DIMENSIONS
      ? getEmbeddingDimensions()
      : undefined,
    configuration: baseConfiguration(),
  });
}
