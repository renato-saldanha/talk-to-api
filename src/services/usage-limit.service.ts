import { Injectable } from "@nestjs/common";
import { PrismaService } from "../core/prisma/prisma.service";
import {
  blockKey,
  getAbuseBlockDays,
  getAbuseStrikesToBlock,
  strikeKey,
  strikeKeyPrefix,
} from "./abuse-block";

const DAY_MS = 24 * 60 * 60 * 1000;

export type BlockStatus =
  | { blocked: false }
  | { blocked: true; blockedAt: Date; days: number };

/**
 * Contadores persistentes no PostgreSQL. Em ambiente serverless nao ha estado
 * em memoria compartilhado entre instancias, entao o banco e a fonte unica.
 * Strikes e bloqueios por IP tambem moram aqui, sem migration (PRD §6 F04).
 */
@Injectable()
export class UsageLimitService {
  constructor(private readonly prisma: PrismaService) {}

  async hit(key: string): Promise<number> {
    const rows = await this.prisma.$queryRaw<Array<{ count: number }>>`
      INSERT INTO "usage_counters" ("key", "count", "updatedAt")
      VALUES (${key}, 1, NOW())
      ON CONFLICT ("key")
      DO UPDATE SET "count" = "usage_counters"."count" + 1, "updatedAt" = NOW()
      RETURNING "count"`;
    return Number(rows[0].count);
  }

  /**
   * Grava o strike da conversa (no maximo um por conversa), conta os strikes
   * da janela posteriores ao ultimo bloqueio e, ao alcancar o limite, grava o
   * bloqueio com o momento do strike. O strike entra antes da contagem, entao
   * de dois encerramentos simultaneos ao menos um enxerga todos (spec.md §3,
   * D-19), e `>=` evita que um strike a mais escape (D-20).
   */
  async recordStrike(
    ipHash: string,
    conversationId: string,
    at: Date,
  ): Promise<{ strikes: number; blocked: boolean }> {
    const windowStart = new Date(at.getTime() - getAbuseBlockDays() * DAY_MS);

    await this.prisma.$executeRaw`
      INSERT INTO "usage_counters" ("key", "count", "updatedAt")
      VALUES (${strikeKey(ipHash, conversationId)}, 1, ${at})
      ON CONFLICT ("key") DO NOTHING`;

    const rows = await this.prisma.$queryRaw<Array<{ strikes: number }>>`
      SELECT COUNT(*)::int AS "strikes" FROM "usage_counters"
      WHERE "key" LIKE ${strikeKeyPrefix(ipHash)}
        AND "updatedAt" > ${windowStart}
        AND "updatedAt" > COALESCE(
          (SELECT "updatedAt" FROM "usage_counters" WHERE "key" = ${blockKey(ipHash)}),
          '-infinity')`;
    const strikes = Number(rows[0].strikes);

    if (strikes < getAbuseStrikesToBlock()) {
      return { strikes, blocked: false };
    }

    await this.prisma.$executeRaw`
      INSERT INTO "usage_counters" ("key", "count", "updatedAt")
      VALUES (${blockKey(ipHash)}, 1, ${at})
      ON CONFLICT ("key") DO UPDATE SET "updatedAt" = EXCLUDED."updatedAt"`;
    return { strikes, blocked: true };
  }

  /**
   * Situacao do bloqueio do hash em `now`: bloqueado enquanto o bloqueio tem
   * menos de `ABUSE_BLOCK_DAYS` dias (no limite exato ja esta liberado). A
   * duracao e lida a cada consulta (spec.md §3, D-05 e D-06) e o relogio entra
   * por parametro.
   */
  async getBlockStatus(ipHash: string, now: Date): Promise<BlockStatus> {
    const rows = await this.prisma.$queryRaw<Array<{ updatedAt: Date }>>`
      SELECT "updatedAt" FROM "usage_counters" WHERE "key" = ${blockKey(ipHash)}`;
    if (rows.length === 0) {
      return { blocked: false };
    }
    const blockedAt = new Date(rows[0].updatedAt);
    const days = getAbuseBlockDays();
    if (now.getTime() >= blockedAt.getTime() + days * DAY_MS) {
      return { blocked: false };
    }
    return { blocked: true, blockedAt, days };
  }

  /**
   * Apaga contadores antigos, mas preserva strikes e bloqueios (prefixo
   * `abuse-`) com menos de `ABUSE_BLOCK_DAYS` dias: apagar um bloqueio antes
   * do prazo o desfaria (Regra 13).
   */
  async purgeOlderThanDays(days: number): Promise<void> {
    const blockDays = getAbuseBlockDays();
    await this.prisma.$executeRaw`
      DELETE FROM "usage_counters"
      WHERE "updatedAt" < NOW() - (${days} * INTERVAL '1 day')
        AND NOT (
          "key" LIKE 'abuse-%'
          AND "updatedAt" >= NOW() - (${blockDays} * INTERVAL '1 day')
        )`;
  }
}
