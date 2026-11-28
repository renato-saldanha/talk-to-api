import { Injectable } from "@nestjs/common";
import { Pinecone } from "@pinecone-database/pinecone";
import { OpenAIEmbeddings } from "@langchain/openai";
import { createEmbeddings } from "../core/llm-config";

// Meio do intervalo vazio entre motivos fortes e fracos no gabarito
// (npm run eval:threshold com text-embedding-3-small): fortes a partir de
// 0,611, fracos até 0,412. Outro modelo de embedding precisa de nova medição.
export const DEFAULT_QUALIFIED_SCORE_THRESHOLD = 0.51;

// Valor inválido cai no padrão: com NaN, nenhum score passaria e todo lead
// seria rejeitado.
export function getQualifiedScoreThreshold(): number {
  const value = parseFloat(process.env.RAG_QUALIFIED_SCORE_THRESHOLD || "");
  return Number.isFinite(value) ? value : DEFAULT_QUALIFIED_SCORE_THRESHOLD;
}

@Injectable()
export class RagService {
  private pinecone?: Pinecone;
  private embeddings?: OpenAIEmbeddings;
  private indexName: string;
  private threshold: number;

  constructor() {
    this.indexName = process.env.PINECONE_INDEX_NAME!;
    this.threshold = getQualifiedScoreThreshold();
  }

  // Clientes criados sob demanda: sem chaves a aplicacao ainda sobe (ex.: /health)
  private getPinecone(): Pinecone {
    if (!this.pinecone) {
      this.pinecone = new Pinecone({
        apiKey: process.env.PINECONE_API_KEY!,
      });
    }
    return this.pinecone;
  }

  private getEmbeddings(): OpenAIEmbeddings {
    if (!this.embeddings) {
      this.embeddings = createEmbeddings();
    }
    return this.embeddings;
  }

  // Erros sobem para quem chamou: devolver 0 aqui transformava qualquer falha
  // (ex.: índice com dimensão diferente do embedding) em "lead não qualificado".
  async querySimilarReasons(reason: string): Promise<number> {
    const embedding = await this.getEmbeddings().embedQuery(reason);
    const index = this.getPinecone().index(this.indexName);

    const queryResponse = await index.query({
      vector: embedding,
      topK: 1,
      includeMetadata: true,
    });

    if (queryResponse.matches && queryResponse.matches.length > 0) {
      return queryResponse.matches[0].score || 0;
    }

    return 0;
  }

  async isQualified(reason: string): Promise<boolean> {
    const score = await this.querySimilarReasons(reason);
    return score >= this.threshold;
  }

  getThreshold(): number {
    return this.threshold;
  }
}
