import { HttpException, HttpStatus } from "@nestjs/common";

export const MSG_LLM_KEY_MISSING =
  "Demonstração indisponível: a chave da API do modelo de linguagem (LLM_API_KEY) não está configurada neste ambiente.";
export const MSG_PINECONE_KEY_MISSING =
  "Demonstração indisponível: a chave da API do Pinecone (PINECONE_API_KEY) não está configurada neste ambiente.";
export const MSG_PROVIDER_NO_CREDIT =
  "Demonstração temporariamente indisponível: o provedor de IA está sem crédito. Tente novamente mais tarde.";
export const MSG_PROVIDER_RATE_LIMIT =
  "O provedor de IA está recebendo muitas requisições agora. Tente novamente em alguns minutos.";
export const MSG_TURN_FAILED =
  "Não foi possível processar a mensagem agora. Tente novamente.";

// Falta de crédito ou limite de gasto: tentar de novo não resolve. Códigos da documentação da OpenAI
// (guides/error-codes e guides/spend-limits, todos com 429); billing_hard_limit_reached é o código antigo, com 400.
const BILLING_ERROR_CODES = new Set([
  "insufficient_quota",
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "billing_hard_limit_reached",
]);
// A documentação avisa que um erro de cobrança pode trazer só este type, com um code mais específico.
const BILLING_ERROR_TYPE = "insufficient_quota";
// O AsyncCaller do @langchain/core troca o 429 insufficient_quota por um Error com este nome, sem status nem code.
const LANGCHAIN_QUOTA_ERROR_NAME = "InsufficientQuotaError";

// Campos que um erro do SDK `openai` pode trazer; qualquer outro valor lançado é lido como objeto vazio.
interface ErrorLike {
  name?: unknown;
  status?: unknown;
  code?: unknown;
  type?: unknown;
  response?: { status?: unknown };
  error?: { code?: unknown; type?: unknown };
}

function asErrorLike(error: unknown): ErrorLike {
  return typeof error === "object" && error !== null
    ? (error as ErrorLike)
    : {};
}

function statusOf(error: unknown): number | undefined {
  const e = asErrorLike(error);
  const status = e.status ?? e.response?.status ?? e.code;
  return typeof status === "number" ? status : undefined;
}

// O SDK copia code e type do corpo para o erro; outros clientes deixam só no corpo.
function providerField(error: unknown, field: "code" | "type"): unknown {
  const e = asErrorLike(error);
  return e[field] ?? e.error?.[field];
}

function isBillingError(error: unknown): boolean {
  const code = providerField(error, "code");
  return (
    asErrorLike(error).name === LANGCHAIN_QUOTA_ERROR_NAME ||
    (typeof code === "string" && BILLING_ERROR_CODES.has(code)) ||
    providerField(error, "type") === BILLING_ERROR_TYPE
  );
}

// Também cobre a chave inválida do Gemini, que responde 400 (não 401) com
// "Please pass a valid API key" ou "API key not valid".
function isMissingKeyMessage(error: any): boolean {
  const message = String(error?.message || "");
  return (
    /api ?key/i.test(message) &&
    /not found|missing|required|must contain|valid api key|not valid/i.test(
      message,
    )
  );
}

/**
 * Converte falhas do provedor de LLM/embeddings/Pinecone (falta de crédito ou
 * limite de gasto, rate limit, chave ausente ou inválida) em HttpException com
 * mensagem clara em português. Retorna null para qualquer outro tipo de erro.
 */
export function mapProviderError(error: unknown): HttpException | null {
  if (error instanceof HttpException) {
    return error;
  }

  // Antes do status: os erros de cobrança também chegam com 429, mas não passam com o tempo.
  if (isBillingError(error)) {
    return new HttpException(
      MSG_PROVIDER_NO_CREDIT,
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  const status = statusOf(error);

  if (status === 429) {
    return new HttpException(
      MSG_PROVIDER_RATE_LIMIT,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  if (status === 401 || status === 403 || isMissingKeyMessage(error)) {
    return new HttpException(
      "Demonstração indisponível: a chave de API de um dos provedores (modelo de linguagem ou Pinecone) está ausente ou inválida.",
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  return null;
}

export function isProviderError(error: unknown): boolean {
  return mapProviderError(error) !== null;
}

// Só identificadores curtos entram no log: a mensagem e o corpo da resposta do provedor podem trazer o texto do lead
// ou dados da conta e nunca entram (integracoes.md §Integrações externas). Valor fora deste formato vira "-".
const SAFE_LOG_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
// Uma chave cabe no formato acima; estes são os prefixos das chaves da OpenAI, do Pinecone, do Google e da Groq
// (Regra 27), no começo do valor ou depois de um separador ("Bearer:sk-…", "invalid_key_sk-…"), em qualquer caixa.
// Limites aceitos para não descartar códigos legítimos como "risk-high": um prefixo colado a letra ou dígito não
// conta, inclusive numa chave ("keysk-…" passaria); um código legítimo com separador antes do prefixo
// ("invalid_sk-format") é descartado, o que só esconde o campo. Um segredo sem prefixo conhecido também passaria.
// O risco é baixo porque code e type vêm do provedor, não do lead.
const KEY_PREFIX = /(^|[^A-Za-z0-9])(sk-|pcsk_|AIza|gsk_)/i;

function safeToken(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isInteger(value)) {
    return String(value);
  }
  return typeof value === "string" &&
    SAFE_LOG_TOKEN.test(value) &&
    !KEY_PREFIX.test(value)
    ? value
    : undefined;
}

// Os erros do SDK `openai` têm name "Error"; a classe (RateLimitError, APIConnectionError) diz mais.
function errorName(error: unknown): string | undefined {
  const name = safeToken(asErrorLike(error).name);
  if (name && name !== "Error") {
    return name;
  }
  const className =
    typeof error === "object" && error !== null
      ? safeToken(error.constructor?.name)
      : undefined;
  return className ?? name;
}

/** Linha de log de uma falha: só a classe, o status, o code e o type do erro, mais o status HTTP da resposta. */
export function failureLogLine(
  context: string,
  error: unknown,
  httpStatus?: number,
): string {
  const fields = [
    `name=${errorName(error) ?? "-"}`,
    `status=${statusOf(error) ?? "-"}`,
    `code=${safeToken(providerField(error, "code")) ?? "-"}`,
    `type=${safeToken(providerField(error, "type")) ?? "-"}`,
  ];
  if (httpStatus !== undefined) {
    fields.push(`httpStatus=${httpStatus}`);
  }
  return `${context} ${fields.join(" ")}`;
}

/**
 * Registra a falha com `console.error` e devolve `false` se o destino do log
 * falhar, sem propagar: um log indisponível não muda a resposta do turno.
 */
export function logFailure(
  context: string,
  error: unknown,
  httpStatus?: number,
): boolean {
  try {
    console.error(failureLogLine(context, error, httpStatus));
    return true;
  } catch {
    return false;
  }
}
