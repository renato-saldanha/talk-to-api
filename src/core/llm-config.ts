import { ChatOpenAI, OpenAIEmbeddings } from "@langchain/openai";

export const DEFAULT_EMBEDDING_DIMENSIONS = 1536;

type Fetch = typeof globalThis.fetch;

// O Gemini (API compatível com a OpenAI) devolve erros dentro de uma lista,
// [{"error": {...}}], e o SDK da OpenAI espera {"error": {...}}. Sem esta
// normalização a mensagem se perde ("400 status code (no body)") e uma chave
// inválida aparece ao lead como erro genérico em vez de 503.
export function unwrapListErrorBodies(baseFetch: Fetch): Fetch {
  return async (input, init) => {
    const response = await baseFetch(input, init);
    if (response.ok) return response;

    const text = await response.text();
    let body = text;
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length === 1 && parsed[0]?.error) {
        body = JSON.stringify(parsed[0]);
      }
    } catch {
      // Corpo que não é JSON segue como veio.
    }

    // O corpo já foi lido e decodificado: tamanho e compressão originais não valem mais.
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

function baseConfiguration() {
  const baseURL = process.env.OPENAI_BASE_URL || process.env.LLM_BASE_URL;
  return baseURL
    ? { baseURL, fetch: unwrapListErrorBodies(globalThis.fetch) }
    : undefined;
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
