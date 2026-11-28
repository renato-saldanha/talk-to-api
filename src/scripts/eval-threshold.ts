import { existsSync } from "fs";
import { createEmbeddings } from "../core/llm-config";
import { STRONG_REASONS } from "../services/pinecone-seed.service";
import { getQualifiedScoreThreshold } from "../services/rag.service";
import { EVAL_CASES } from "./threshold-eval-cases";
import { ScoredCase, summarize, topScore } from "./threshold-eval";

// Mede o score de cada caso do gabarito contra o motivo forte mais próximo. É a
// mesma conta que o Pinecone faz (métrica de cosseno, topK 1), então não precisa
// do índice: só da chave do provedor de embeddings.
//
// Uso: npm run eval:threshold                          (lê o .env)
//      ENV_FILE=.env.gemini.local npm run eval:threshold  (outro provedor)

function loadEnvFile(): void {
  const file = process.env.ENV_FILE || ".env";
  if (existsSync(file)) {
    (process as any).loadEnvFile(file);
  } else if (process.env.ENV_FILE) {
    throw new Error(`Arquivo ${file} não encontrado`);
  }
}

async function main(): Promise<void> {
  loadEnvFile();

  const embeddings = createEmbeddings();
  const threshold = getQualifiedScoreThreshold();

  // Sequencial e com embedQuery, como o RagService e o seed fazem.
  const references: number[][] = [];
  for (const reason of STRONG_REASONS) {
    references.push(await embeddings.embedQuery(reason));
  }
  const scored: ScoredCase[] = [];
  for (const evalCase of EVAL_CASES) {
    const vector = await embeddings.embedQuery(evalCase.text);
    scored.push({ ...evalCase, score: topScore(vector, references) });
  }

  const model = process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small";
  const dims = process.env.EMBEDDING_DIMENSIONS
    ? `${process.env.EMBEDDING_DIMENSIONS} dimensões`
    : "dimensões padrão do modelo";
  console.log(`Embedding: ${model} (${dims})`);
  console.log(`Limiar atual: ${threshold}\n`);
  console.log(" score  esperado  com o limiar  motivo");
  for (const c of [...scored].sort((a, b) => b.score - a.score)) {
    const ok = c.score >= threshold === (c.expected === "strong");
    const expected = c.expected === "strong" ? "forte " : "fraco ";
    console.log(
      ` ${c.score.toFixed(3)}  ${expected}    ${ok ? "acerta" : "ERRA  "}        ${c.text}`,
    );
  }

  const s = summarize(scored, threshold);
  console.log(
    `\nFortes: mínimo ${s.minStrong.toFixed(3)} | fracos: máximo ${s.maxWeak.toFixed(3)}`,
  );
  console.log(`Acertos com o limiar ${threshold}: ${s.hits}/${s.total}`);
  console.log(
    s.separated
      ? `Os grupos se separam. Limiar sugerido (meio do intervalo vazio): ${s.suggestedThreshold}`
      : "Os grupos se sobrepõem: nenhum limiar acerta todos os casos. Revise os motivos fortes.",
  );
}

main().catch((error) => {
  console.error("Erro na avaliação do limiar:", error?.message || error);
  process.exit(1);
});
