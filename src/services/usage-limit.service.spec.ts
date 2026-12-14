import { UsageLimitService } from "./usage-limit.service";

const HASH = "0a45682780019ce2";
const DAY_MS = 24 * 60 * 60 * 1000;
const AT = new Date("2026-12-09T14:00:00.000Z");

// Chamada de um template tag do Prisma: [partes do SQL, ...parâmetros].
function sqlOf(call: unknown[]): string {
  return (call[0] as string[]).join("?");
}

function paramsOf(call: unknown[]): unknown[] {
  return call.slice(1);
}

describe("UsageLimitService", () => {
  const originalEnv = process.env;
  let prisma: { $queryRaw: jest.Mock; $executeRaw: jest.Mock };
  let service: UsageLimitService;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.ABUSE_STRIKES_TO_BLOCK;
    delete process.env.ABUSE_BLOCK_DAYS;
    prisma = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    service = new UsageLimitService(prisma as any);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("increments a counter atomically and returns the new value", async () => {
    prisma.$queryRaw.mockResolvedValue([{ count: 3 }]);

    await expect(service.hit("global:2026-10-28")).resolves.toBe(3);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  describe("purgeOlderThanDays", () => {
    it("envia os dois prazos como parâmetros: o da limpeza e o dos strikes e bloqueios", async () => {
      await service.purgeOlderThanDays(2);

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const call = prisma.$executeRaw.mock.calls[0];
      expect(paramsOf(call)).toEqual([2, 7]);
      expect(sqlOf(call)).toContain(`LIKE 'abuse-%'`);
    });

    it("propaga a falha do banco", async () => {
      prisma.$executeRaw.mockRejectedValue(new Error("falha do banco"));

      await expect(service.purgeOlderThanDays(2)).rejects.toThrow(
        "falha do banco",
      );
    });

    it("usa ABUSE_BLOCK_DAYS no prazo dos strikes e bloqueios", async () => {
      process.env.ABUSE_BLOCK_DAYS = "1";
      await service.purgeOlderThanDays(2);

      expect(paramsOf(prisma.$executeRaw.mock.calls[0])).toEqual([2, 1]);
    });
  });

  describe("recordStrike", () => {
    it("grava o strike com a chave e o momento como parâmetros e conta a janela", async () => {
      prisma.$queryRaw.mockResolvedValue([{ strikes: 1 }]);

      const result = await service.recordStrike(HASH, "conv-1", AT);

      expect(result).toEqual({ strikes: 1, blocked: false });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const insert = prisma.$executeRaw.mock.calls[0];
      expect(sqlOf(insert)).toContain("ON CONFLICT");
      expect(sqlOf(insert)).toContain("DO NOTHING");
      expect(paramsOf(insert)).toEqual([`abuse-strike:${HASH}:conv-1`, AT]);

      const count = prisma.$queryRaw.mock.calls[0];
      expect(paramsOf(count)).toEqual([
        `abuse-strike:${HASH}:%`,
        new Date(AT.getTime() - 7 * DAY_MS),
        `abuse-block:${HASH}`,
      ]);
    });

    it("a janela de strikes é estrita: o strike com exatamente ABUSE_BLOCK_DAYS dias não conta", async () => {
      prisma.$queryRaw.mockResolvedValue([{ strikes: 1 }]);

      await service.recordStrike(HASH, "conv-1", AT);

      const sql = sqlOf(prisma.$queryRaw.mock.calls[0]);
      expect(sql).toMatch(/AND "updatedAt" > \?\s+AND "updatedAt" > COALESCE/);
    });

    it("grava o bloqueio com o momento do strike quando alcança o limite", async () => {
      prisma.$queryRaw.mockResolvedValue([{ strikes: 3 }]);

      const result = await service.recordStrike(HASH, "conv-3", AT);

      expect(result).toEqual({ strikes: 3, blocked: true });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      const block = prisma.$executeRaw.mock.calls[1];
      expect(paramsOf(block)).toEqual([`abuse-block:${HASH}`, AT]);
    });

    it("não grava o bloqueio um strike abaixo do limite", async () => {
      prisma.$queryRaw.mockResolvedValue([{ strikes: 2 }]);

      await expect(service.recordStrike(HASH, "conv-2", AT)).resolves.toEqual({
        strikes: 2,
        blocked: false,
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it("bloqueia também com mais strikes que o limite (concorrência)", async () => {
      prisma.$queryRaw.mockResolvedValue([{ strikes: 4 }]);

      await expect(service.recordStrike(HASH, "conv-4", AT)).resolves.toEqual({
        strikes: 4,
        blocked: true,
      });
    });

    it("usa ABUSE_STRIKES_TO_BLOCK e ABUSE_BLOCK_DAYS", async () => {
      process.env.ABUSE_STRIKES_TO_BLOCK = "2";
      process.env.ABUSE_BLOCK_DAYS = "1";
      prisma.$queryRaw.mockResolvedValue([{ strikes: 2 }]);

      const result = await service.recordStrike(HASH, "conv-2", AT);

      expect(result.blocked).toBe(true);
      expect(paramsOf(prisma.$queryRaw.mock.calls[0])[1]).toEqual(
        new Date(AT.getTime() - DAY_MS),
      );
    });

    it("propaga a falha do banco sem gravar o bloqueio", async () => {
      prisma.$executeRaw.mockRejectedValueOnce(new Error("falha do banco"));

      await expect(service.recordStrike(HASH, "conv-1", AT)).rejects.toThrow(
        "falha do banco",
      );
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
  });

  describe("getBlockStatus", () => {
    const NOW = new Date("2026-12-09T14:00:00.000Z");

    function blockedAgo(ms: number): void {
      prisma.$queryRaw.mockResolvedValue([
        { updatedAt: new Date(NOW.getTime() - ms) },
      ]);
    }

    it("devolve livre sem a linha de bloqueio", async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await expect(service.getBlockStatus(HASH, NOW)).resolves.toEqual({
        blocked: false,
      });
      expect(paramsOf(prisma.$queryRaw.mock.calls[0])).toEqual([
        `abuse-block:${HASH}`,
      ]);
    });

    it("devolve bloqueado com o momento e a duração enquanto não passou ABUSE_BLOCK_DAYS", async () => {
      blockedAgo(7 * DAY_MS - 60_000);

      await expect(service.getBlockStatus(HASH, NOW)).resolves.toEqual({
        blocked: true,
        blockedAt: new Date(NOW.getTime() - (7 * DAY_MS - 60_000)),
        days: 7,
      });
    });

    it("libera no limite exato de 7 dias", async () => {
      blockedAgo(7 * DAY_MS);

      await expect(service.getBlockStatus(HASH, NOW)).resolves.toEqual({
        blocked: false,
      });
    });

    it("libera depois de 7 dias e 1 minuto", async () => {
      blockedAgo(7 * DAY_MS + 60_000);

      await expect(service.getBlockStatus(HASH, NOW)).resolves.toEqual({
        blocked: false,
      });
    });

    it("lê ABUSE_BLOCK_DAYS a cada consulta", async () => {
      process.env.ABUSE_BLOCK_DAYS = "1";
      blockedAgo(DAY_MS - 60_000);
      await expect(service.getBlockStatus(HASH, NOW)).resolves.toMatchObject({
        blocked: true,
        days: 1,
      });

      blockedAgo(DAY_MS + 60_000);
      await expect(service.getBlockStatus(HASH, NOW)).resolves.toEqual({
        blocked: false,
      });
    });

    it("propaga a falha do banco", async () => {
      prisma.$queryRaw.mockRejectedValue(new Error("falha do banco"));

      await expect(service.getBlockStatus(HASH, NOW)).rejects.toThrow(
        "falha do banco",
      );
    });
  });
});
