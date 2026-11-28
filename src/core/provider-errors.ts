import { HttpException, HttpStatus } from "@nestjs/common";

export const MSG_LLM_KEY_MISSING =
  "Demonstração indisponível: a chave da API do modelo de linguagem (LLM_API_KEY) não está configurada neste ambiente.";
export const MSG_PINECONE_KEY_MISSING =
  "Demonstração indisponível: a chave da API do Pinecone (PINECONE_API_KEY) não está configurada neste ambiente.";

function statusOf(error: any): number | undefined {
  const status = error?.status ?? error?.response?.status ?? error?.code;
  return typeof status === "number" ? status : undefined;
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
 * Converte falhas do provedor de LLM/embeddings/Pinecone (chave ausente ou
 * invalida, cota excedida) em HttpException com mensagem clara em portugues.
 * Retorna null para qualquer outro tipo de erro.
 */
export function mapProviderError(error: any): HttpException | null {
  if (error instanceof HttpException) {
    return error;
  }

  const status = statusOf(error);

  if (status === 429) {
    return new HttpException(
      "A cota gratuita do provedor de IA foi atingida no momento. Tente novamente em alguns minutos ou amanhã.",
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

export function isProviderError(error: any): boolean {
  return mapProviderError(error) !== null;
}
