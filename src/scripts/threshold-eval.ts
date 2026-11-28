// Funções puras da avaliação do limiar de qualificação (sem rede), testadas em
// threshold-eval.spec.ts. O script que chama o provedor é eval-threshold.ts.

export interface EvalCase {
  text: string;
  expected: "strong" | "weak";
}

export interface ScoredCase extends EvalCase {
  score: number;
}

export interface EvalSummary {
  minStrong: number;
  maxWeak: number;
  separated: boolean;
  suggestedThreshold: number | null;
  hits: number;
  total: number;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(
      `Vetores com dimensões diferentes: ${a.length} e ${b.length}`,
    );
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Mesmo critério do RagService: score do motivo forte mais próximo (topK 1).
export function topScore(vector: number[], references: number[][]): number {
  return Math.max(...references.map((ref) => cosineSimilarity(vector, ref)));
}

export function summarize(cases: ScoredCase[], threshold: number): EvalSummary {
  const strong = cases.filter((c) => c.expected === "strong");
  const weak = cases.filter((c) => c.expected === "weak");
  const minStrong = Math.min(...strong.map((c) => c.score));
  const maxWeak = Math.max(...weak.map((c) => c.score));
  const separated = minStrong > maxWeak;
  const hits = cases.filter(
    (c) => c.score >= threshold === (c.expected === "strong"),
  ).length;

  return {
    minStrong,
    maxWeak,
    separated,
    // Meio do intervalo vazio entre os grupos: a maior margem para os dois lados.
    suggestedThreshold: separated
      ? Math.round(((minStrong + maxWeak) / 2) * 1000) / 1000
      : null,
    hits,
    total: cases.length,
  };
}
