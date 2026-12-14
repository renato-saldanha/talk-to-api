import { createHash } from "crypto";
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";
import { UsageLimitService } from "../../src/services/usage-limit.service";
import { PrismaService } from "../../src/core/prisma/prisma.service";

/**
 * Strikes e bloqueio por IP contra um Postgres real (Regras 11 e 13; PRD §6
 * F04): a janela, o bloqueio, a limpeza e os encerramentos simultâneos, que
 * nos testes de unidade só passam por um Prisma simulado. Roda quando
 * `TEST_DATABASE_URL` aponta para um banco local (a CI sobe um `postgres:16`);
 * sem a variável, o bloco aparece como pulado, com o motivo.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
// O teste aplica as migrations e grava contadores: uma URL da Neon por engano
// mexeria na produção, então só host local é aceito.
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

if (
  TEST_DATABASE_URL &&
  !LOCAL_HOSTS.includes(new URL(TEST_DATABASE_URL).hostname)
) {
  throw new Error(
    "TEST_DATABASE_URL precisa apontar para um Postgres local (localhost ou 127.0.0.1).",
  );
}

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const title = "strikes e bloqueio por IP com Postgres real";
if (!TEST_DATABASE_URL) {
  // O Jest não mostra o nome nem o console de um arquivo todo pulado: o motivo
  // vai direto para o stderr.
  process.stderr.write(
    `${title}: pulado porque TEST_DATABASE_URL está ausente (veja README §Testes).\n`,
  );
}

describeWithDatabase(title, () => {
  let prisma: PrismaClient;
  let service: UsageLimitService;
  let counter = 0;
  const usedHashes: string[] = [];
  const originalEnv = {
    strikes: process.env.ABUSE_STRIKES_TO_BLOCK,
    days: process.env.ABUSE_BLOCK_DAYS,
  };

  // Hash sintético próprio de cada teste: a limpeza apaga só o que ele criou.
  const nextHash = (): string => {
    const hash = createHash("sha256")
      .update(`f04-integracao-${process.pid}-${Date.now()}-${++counter}`)
      .digest("hex")
      .slice(0, 16);
    usedHashes.push(hash);
    return hash;
  };

  const ago = (ms: number): Date => new Date(Date.now() - ms);

  const rowsOf = (prefix: string) =>
    prisma.usageCounter.findMany({ where: { key: { startsWith: prefix } } });

  beforeAll(() => {
    execSync("npx prisma migrate deploy", {
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: "pipe",
    });
    prisma = new PrismaClient({
      datasources: { db: { url: TEST_DATABASE_URL } },
    });
    service = new UsageLimitService(prisma as PrismaService);
  }, 120000);

  beforeEach(() => {
    delete process.env.ABUSE_STRIKES_TO_BLOCK;
    delete process.env.ABUSE_BLOCK_DAYS;
  });

  afterEach(() => {
    for (const [name, value] of [
      ["ABUSE_STRIKES_TO_BLOCK", originalEnv.strikes],
      ["ABUSE_BLOCK_DAYS", originalEnv.days],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.usageCounter.deleteMany({
      where: {
        OR: usedHashes.flatMap((hash) => [
          { key: { startsWith: `abuse-strike:${hash}:` } },
          { key: `abuse-block:${hash}` },
        ]),
      },
    });
    await prisma.usageCounter.deleteMany({
      where: { key: { startsWith: `ip-day:f04-integracao-${process.pid}` } },
    });
    await prisma.$disconnect();
  });

  it("bloqueia no 3º strike da janela, com o momento do 3º strike", async () => {
    const hash = nextHash();
    const thirdAt = ago(HOUR_MS);

    await expect(
      service.recordStrike(hash, "c1", ago(3 * HOUR_MS)),
    ).resolves.toEqual({ strikes: 1, blocked: false });
    await expect(
      service.recordStrike(hash, "c2", ago(2 * HOUR_MS)),
    ).resolves.toEqual({ strikes: 2, blocked: false });
    await expect(service.recordStrike(hash, "c3", thirdAt)).resolves.toEqual({
      strikes: 3,
      blocked: true,
    });

    const [block] = await rowsOf(`abuse-block:${hash}`);
    expect(block.updatedAt.getTime()).toBe(thirdAt.getTime());
    const status = await service.getBlockStatus(hash, new Date());
    expect(status).toEqual({ blocked: true, blockedAt: thirdAt, days: 7 });
  });

  it("ignora strikes fora da janela de 7 dias", async () => {
    const hash = nextHash();

    await service.recordStrike(hash, "c1", ago(8 * DAY_MS));
    await service.recordStrike(hash, "c2", ago(7 * DAY_MS + HOUR_MS));
    const third = await service.recordStrike(hash, "c3", new Date());

    expect(third).toEqual({ strikes: 1, blocked: false });
    expect(await rowsOf(`abuse-block:${hash}`)).toHaveLength(0);
  });

  // Fronteira da janela (D-05): o strike com exatamente ABUSE_BLOCK_DAYS dias
  // já não conta; 1 ms mais novo ainda conta. Cobre cada duração, não só 7.
  it.each([1, 3, 7, 30])(
    "a janela de strikes é estrita no limite exato de %i dia(s)",
    async (windowDays) => {
      process.env.ABUSE_BLOCK_DAYS = String(windowDays);
      const at = new Date("2026-12-09T14:00:00.000Z");
      const boundary = new Date(at.getTime() - windowDays * DAY_MS);
      const justInside = new Date(boundary.getTime() + 1);
      const exact = nextHash();
      const inside = nextHash();

      await service.recordStrike(exact, "c1", boundary);
      await expect(service.recordStrike(exact, "c2", at)).resolves.toEqual({
        strikes: 1,
        blocked: false,
      });

      await service.recordStrike(inside, "c1", justInside);
      await expect(service.recordStrike(inside, "c2", at)).resolves.toEqual({
        strikes: 2,
        blocked: false,
      });
      expect(await rowsOf(`abuse-block:${exact}`)).toHaveLength(0);
      expect(await rowsOf(`abuse-block:${inside}`)).toHaveLength(0);
    },
  );

  it("libera depois de ABUSE_BLOCK_DAYS dias e zera a contagem", async () => {
    const hash = nextHash();
    const minute = 60 * 1000;
    const base = 7 * DAY_MS + minute;
    await service.recordStrike(hash, "c1", ago(base + 3 * minute));
    await service.recordStrike(hash, "c2", ago(base + 2 * minute));
    const blocking = await service.recordStrike(hash, "c3", ago(base + minute));
    expect(blocking.blocked).toBe(true);

    await expect(service.getBlockStatus(hash, new Date())).resolves.toEqual({
      blocked: false,
    });
    await expect(service.recordStrike(hash, "c4", new Date())).resolves.toEqual(
      { strikes: 1, blocked: false },
    );
  });

  it("respeita ABUSE_STRIKES_TO_BLOCK e ABUSE_BLOCK_DAYS", async () => {
    process.env.ABUSE_STRIKES_TO_BLOCK = "2";
    process.env.ABUSE_BLOCK_DAYS = "1";
    const hash = nextHash();

    await service.recordStrike(hash, "c1", ago(2 * HOUR_MS));
    const second = await service.recordStrike(hash, "c2", ago(HOUR_MS));

    expect(second).toEqual({ strikes: 2, blocked: true });
    await expect(service.getBlockStatus(hash, new Date())).resolves.toEqual(
      expect.objectContaining({ blocked: true, days: 1 }),
    );
    await expect(
      service.getBlockStatus(hash, new Date(Date.now() + DAY_MS)),
    ).resolves.toEqual({ blocked: false });
  });

  it("strike repetido da mesma conversa não soma", async () => {
    const hash = nextHash();

    await service.recordStrike(hash, "c1", ago(2 * HOUR_MS));
    const again = await service.recordStrike(hash, "c1", ago(HOUR_MS));

    expect(again).toEqual({ strikes: 1, blocked: false });
    expect(await rowsOf(`abuse-strike:${hash}:`)).toHaveLength(1);
  });

  it("a limpeza preserva strikes e bloqueios recentes e apaga o resto", async () => {
    const hash = nextHash();
    const counterKey = `ip-day:f04-integracao-${process.pid}:antigo`;
    const insert = (key: string, updatedAt: Date) =>
      prisma.usageCounter.create({ data: { key, count: 1, updatedAt } });
    await insert(`abuse-block:${hash}`, ago(3 * DAY_MS));
    await insert(`abuse-strike:${hash}:c5`, ago(5 * DAY_MS));
    await insert(`abuse-strike:${hash}:c8`, ago(8 * DAY_MS));
    await insert(counterKey, ago(3 * DAY_MS));

    await service.purgeOlderThanDays(2);

    expect(await rowsOf(`abuse-block:${hash}`)).toHaveLength(1);
    expect(await rowsOf(`abuse-strike:${hash}:c5`)).toHaveLength(1);
    expect(await rowsOf(`abuse-strike:${hash}:c8`)).toHaveLength(0);
    expect(await rowsOf(counterKey)).toHaveLength(0);
  });

  it("encerramentos simultâneos bloqueiam: uma linha de bloqueio e ao menos um blocked", async () => {
    const hash = nextHash();
    const at = ago(HOUR_MS);

    const results = await Promise.all(
      ["c1", "c2", "c3"].map((id) => service.recordStrike(hash, id, at)),
    );

    expect(results.some((result) => result.blocked)).toBe(true);
    expect(await rowsOf(`abuse-block:${hash}`)).toHaveLength(1);
    expect(await rowsOf(`abuse-strike:${hash}:`)).toHaveLength(3);
  });
});
