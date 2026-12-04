export type MessageClassification = "valid" | "repetition" | "no_text";

// Pontuação que não conta na comparação quando fica nas pontas da mensagem.
const EDGE_PUNCTUATION = ".,!?…;:";

// Remove das duas pontas qualquer sequência de pontuação da lista e de espaço
// em branco, até restar outro caractere (emoji, aspas, parênteses e hífen ficam).
const EDGES = new RegExp(
  `^[\\s${EDGE_PUNCTUATION}]+|[\\s${EDGE_PUNCTUATION}]+$`,
  "gu",
);

// Qualquer letra ou número de qualquer alfabeto. Emoji e símbolos não casam.
const HAS_LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;

/**
 * Normaliza a mensagem para comparação, nesta ordem: NFC, espaços das pontas,
 * minúsculas, espaços internos repetidos reduzidos a um e pontuação das pontas.
 * A pontuação interna não é removida: "3.5" continua diferente de "35".
 */
export function normalizeMessage(text: string): string {
  return text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(EDGES, "");
}

/**
 * Classifica a mensagem do lead sem banco, sem LLM e sem estado entre chamadas.
 * `no_text` é testado primeiro: ele vence a repetição, então "😀" depois de "😀"
 * é `no_text`, e a mensagem sem texto nem chega à normalização.
 */
export function classifyMessage(
  content: string,
  previousContent?: string | null,
): MessageClassification {
  if (!HAS_LETTER_OR_NUMBER.test(content)) {
    return "no_text";
  }
  if (
    previousContent != null &&
    normalizeMessage(content) === normalizeMessage(previousContent)
  ) {
    return "repetition";
  }
  return "valid";
}
