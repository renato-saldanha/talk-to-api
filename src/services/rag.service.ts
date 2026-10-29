import { Injectable } from "@nestjs/common";
import { Pinecone } from "@pinecone-database/pinecone";
import { OpenAIEmbeddings } from "@langchain/openai";
import { createEmbeddings } from "../core/llm-config";
import { isProviderError } from "../core/provider-errors";

@Injectable()
export class RagService {
  private pinecone?: Pinecone;
  private embeddings?: OpenAIEmbeddings;
  private indexName: string;
  private threshold: number;

  constructor() {
    this.indexName = process.env.PINECONE_INDEX_NAME!;
    this.threshold = parseFloat(
      process.env.RAG_QUALIFIED_SCORE_THRESHOLD || "0.75",
    );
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

  async querySimilarReasons(reason: string): Promise<number> {
    try {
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
    } catch (error) {
      if (isProviderError(error)) {
        throw error;
      }
      console.error("Error querying Pinecone:", error);
      return 0;
    }
  }

  async isQualified(reason: string): Promise<boolean> {
    const score = await this.querySimilarReasons(reason);
    return score >= this.threshold;
  }

  getThreshold(): number {
    return this.threshold;
  }
}
