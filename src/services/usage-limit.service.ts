import { Injectable } from "@nestjs/common";
import { PrismaService } from "../core/prisma/prisma.service";

/**
 * Contadores persistentes no PostgreSQL. Em ambiente serverless nao ha estado
 * em memoria compartilhado entre instancias, entao o banco e a fonte unica.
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

  async purgeOlderThanDays(days: number): Promise<void> {
    await this.prisma.$executeRaw`
      DELETE FROM "usage_counters"
      WHERE "updatedAt" < NOW() - (${days} * INTERVAL '1 day')`;
  }
}
