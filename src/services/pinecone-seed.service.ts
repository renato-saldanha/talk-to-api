import { Injectable, Logger } from "@nestjs/common";
import { Pinecone } from "@pinecone-database/pinecone";
import { OpenAIEmbeddings } from "@langchain/openai";
import { createEmbeddings, getEmbeddingDimensions } from "../core/llm-config";

// Exportada para o script de avaliação do limiar medir contra a mesma lista.
export const STRONG_REASONS = [
  "Quero sair do aluguel e ter minha casa própria",
  "Vou me casar e precisamos de um lugar para morar",
  "Minha família está crescendo e o apartamento ficou pequeno",
  "O proprietário pediu o imóvel e preciso me mudar em poucos meses",
  "Fui transferido a trabalho e vou me mudar de cidade",
];

@Injectable()
export class PineconeSeedService {
  private readonly logger = new Logger(PineconeSeedService.name);
  private pinecone?: Pinecone;
  private embeddings?: OpenAIEmbeddings;
  private indexName: string;
  private environment: string;

  private readonly strongReasons = STRONG_REASONS;

  constructor() {
    this.indexName = process.env.PINECONE_INDEX_NAME!;
    this.environment = process.env.PINECONE_ENVIRONMENT || "gcp-starter";
  }

  // Clientes criados sob demanda: sem chaves a aplicacao ainda sobe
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

  async seed(): Promise<void> {
    try {
      this.logger.log("Starting Pinecone seed process...");

      const skipSeed = process.env.SKIP_PINECONE_SEED === "1";
      if (skipSeed) {
        this.logger.log("Skipping Pinecone seed (SKIP_PINECONE_SEED=1)");
        return;
      }

      await this.ensureIndexExists();

      const index = this.getPinecone().index(this.indexName);
      const stats = await index.describeIndexStats();
      const total = stats.totalRecordCount ?? 0;
      const ids = this.strongReasons.map((_, i) => `reason-${i + 1}`);

      // Pular só quando o índice já tem exatamente a lista atual: assim uma
      // mudança nos motivos (ex.: troca de tema) chega ao Pinecone no próximo seed.
      if (total > 0) {
        const { records } = await index.fetch(ids);
        const upToDate =
          total === ids.length &&
          ids.every(
            (id, i) => records[id]?.metadata?.text === this.strongReasons[i],
          );
        if (upToDate) {
          this.logger.log(
            `Index already contains the ${total} current reasons. Skipping seed.`,
          );
          return;
        }
        this.logger.log("Index has outdated reasons. Updating...");
      }

      this.logger.log("Populating index with strong reasons...");

      const vectors = [];
      for (let i = 0; i < this.strongReasons.length; i++) {
        const reason = this.strongReasons[i];
        const embedding = await this.getEmbeddings().embedQuery(reason);

        vectors.push({
          id: `reason-${i + 1}`,
          values: embedding,
          metadata: {
            text: reason,
            type: "strong_reason",
            index: i + 1,
          },
        });
      }

      // Upsert sobrescreve os ids reason-1..N; motivos além de N (lista que
      // encolheu) continuariam qualificando leads, então são removidos.
      await index.upsert(vectors);
      if (total > ids.length) {
        const listed = await index.listPaginated({ prefix: "reason-" });
        const stale = (listed.vectors ?? [])
          .map((v) => v.id)
          .filter((id): id is string => !!id && !ids.includes(id));
        if (stale.length > 0) await index.deleteMany(stale);
      }
      this.logger.log(
        `Successfully seeded ${this.strongReasons.length} strong reasons`,
      );
    } catch (error) {
      this.logger.error("Error seeding Pinecone:", error);
      throw error;
    }
  }

  private getServerlessSpec(): { cloud: "aws" | "gcp"; region: string } {
    const env = (this.environment || "").toLowerCase();
    // "gcp-starter" é o nome legado do plano gratuito, que hoje só aceita
    // índices serverless em aws/us-east-1 (gcp/us-central1 responde 400).
    if (env.startsWith("gcp") && env !== "gcp-starter") {
      return { cloud: "gcp", region: "us-central1" };
    }
    return { cloud: "aws", region: "us-east-1" };
  }

  private async ensureIndexExists(): Promise<void> {
    try {
      const indexList = await this.getPinecone().listIndexes();
      const indexExists = indexList.indexes?.some(
        (idx) => idx.name === this.indexName,
      );

      if (!indexExists) {
        const { cloud, region } = this.getServerlessSpec();
        this.logger.log(
          `Creating index: ${this.indexName} (${cloud}/${region})`,
        );
        await this.getPinecone().createIndex({
          name: this.indexName,
          dimension: getEmbeddingDimensions(),
          metric: "cosine",
          waitUntilReady: true,
          spec: {
            serverless: {
              cloud,
              region,
            },
          },
        });

        this.logger.log("Waiting for index to be ready...");
        await new Promise((resolve) => setTimeout(resolve, 10000));
      } else {
        const description = await this.getPinecone().describeIndex(
          this.indexName,
        );
        const expected = getEmbeddingDimensions();
        if (description?.dimension && description.dimension !== expected) {
          throw new Error(
            `Index ${this.indexName} has dimension ${description.dimension}, but EMBEDDING_DIMENSIONS is ${expected}. Delete the index or use another PINECONE_INDEX_NAME.`,
          );
        }
        this.logger.log(`Index ${this.indexName} already exists`);
      }
    } catch (error) {
      this.logger.error("Error ensuring index exists:", error);
      throw error;
    }
  }
}
