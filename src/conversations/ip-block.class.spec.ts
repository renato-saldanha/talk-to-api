import { createHash } from "crypto";
import { HttpException } from "@nestjs/common";
import { FunnelStep } from "@prisma/client";
import { MessageProtectionGuard } from "./message-protection.guard";
import { AbuseStrikeService } from "./abuse-strike.service";
import { AbuseClosedEvent } from "./abuse-closure";

/**
 * Teste de classe do bloqueio por IP (zona vermelha, Regras 10, 11 e 12): um
 * lote de IPs hostis gerado com semente fixa passa pelo guard e pelo ouvinte
 * reais, com um contador em memória fiel ao SQL da spec (§6), e é comparado a
 * um oráculo escrito a partir do PRD §6 F04, sem chamar o código sob teste.
 * Os controles negativos rodam a mesma bateria com o bloqueio checado depois
 * dos contadores e com um log que escreve o IP, e precisam reprovar.
 */

const SEED = 20261209;
const CASES = 200;
const NOW = new Date("2026-12-09T14:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Gerador determinístico (mulberry32): o mesmo lote em toda execução.
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface FakeRequest {
  headers: Record<string, unknown>;
  ip?: string;
}

function generateRequests(): FakeRequest[] {
  const random = createRandom(SEED);
  const int = (max: number) => Math.floor(random() * max);
  const ipv4 = () => `${1 + int(223)}.${int(256)}.${int(256)}.${1 + int(254)}`;
  const ipv6 = () =>
    Array.from({ length: 8 }, () => int(65536).toString(16)).join(":");
  const invisible = ["\u200b", "\u2060", "\ufeff", "\u00a0"];
  const pick = <T>(list: T[]): T => list[int(list.length)];

  return Array.from({ length: CASES }, (_unused, i): FakeRequest => {
    switch (i % 10) {
      case 0:
        return { headers: { "x-real-ip": ipv4() } };
      case 1:
        return { headers: { "x-real-ip": ipv6() } };
      case 2:
        return {
          headers: {
            "x-forwarded-for": `${ipv4()}, ${ipv4()}, ${ipv6()}`,
          },
        };
      case 3:
        return { headers: { "x-real-ip": `  \t${ipv4()}\t  ` } };
      case 4:
        return { headers: { "x-real-ip": `${pick(invisible)}${ipv4()}` } };
      case 5:
        return { headers: { "x-real-ip": `${ipv4()}.`.repeat(40) } };
      case 6:
        return {
          headers: { "x-real-ip": ipv4(), "x-forwarded-for": ipv4() },
        };
      case 7:
        return { headers: { "x-forwarded-for": [ipv4(), ipv4()] } };
      case 8:
        return { headers: {}, ip: `::ffff:${ipv4()}` };
      default:
        return { headers: {} };
    }
  });
}

// Oráculo do IP: PRD §6 F04 ("o mesmo hash que o guard já usa"); o guard lê
// X-Real-IP, depois o primeiro endereço de X-Forwarded-For, depois req.ip.
function expectedIp(req: FakeRequest): string {
  const real = req.headers["x-real-ip"];
  const forwarded = req.headers["x-forwarded-for"];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return (
    (real as string) ||
    (first ? String(first).split(",")[0].trim() : "") ||
    req.ip ||
    "unknown"
  );
}

const expectedHash = (ip: string): string =>
  createHash("sha256").update(ip).digest("hex").slice(0, 16);

/** Contador em memória com a semântica das consultas da spec §6. */
class MemoryUsage {
  rows = new Map<string, { count: number; updatedAt: Date }>();
  hits: string[] = [];
  purges = 0;

  async hit(key: string): Promise<number> {
    this.hits.push(key);
    const row = this.rows.get(key) ?? { count: 0, updatedAt: NOW };
    row.count += 1;
    row.updatedAt = NOW;
    this.rows.set(key, row);
    return row.count;
  }

  async purgeOlderThanDays(): Promise<void> {
    this.purges += 1;
  }

  async recordStrike(ipHash: string, conversationId: string, at: Date) {
    const key = `abuse-strike:${ipHash}:${conversationId}`;
    if (!this.rows.has(key)) {
      this.rows.set(key, { count: 1, updatedAt: at });
    }
    const block = this.rows.get(`abuse-block:${ipHash}`);
    const windowStart = at.getTime() - 7 * DAY_MS;
    let strikes = 0;
    for (const [rowKey, row] of this.rows) {
      if (
        rowKey.startsWith(`abuse-strike:${ipHash}:`) &&
        row.updatedAt.getTime() > windowStart &&
        (!block || row.updatedAt.getTime() > block.updatedAt.getTime())
      ) {
        strikes += 1;
      }
    }
    if (strikes < 3) {
      return { strikes, blocked: false };
    }
    this.rows.set(`abuse-block:${ipHash}`, { count: 1, updatedAt: at });
    return { strikes, blocked: true };
  }

  async getBlockStatus(ipHash: string, now: Date) {
    const block = this.rows.get(`abuse-block:${ipHash}`);
    if (!block || now.getTime() >= block.updatedAt.getTime() + 7 * DAY_MS) {
      return { blocked: false as const };
    }
    return { blocked: true as const, blockedAt: block.updatedAt, days: 7 };
  }
}

interface Implementation {
  /** Roda o guard; devolve o status HTTP (200 se passou). */
  guard(req: FakeRequest): Promise<number>;
  strikes(req: FakeRequest): {
    options: { onAbuseClosed?: (event: AbuseClosedEvent) => Promise<void> };
    blocked: () => boolean;
  };
}

const event = (n: number): AbuseClosedEvent => ({
  conversationId: `conv-classe-${n}`,
  finishedAt: new Date(NOW.getTime() - HOUR_MS + n * 1000),
  funnelStep: FunnelStep.collect_name,
  rule: "repetition",
  streak: 3,
});

function realImplementation(usage: MemoryUsage): Implementation {
  const guard = new MessageProtectionGuard(usage as any);
  const strikes = new AbuseStrikeService(usage as any);
  return {
    guard: async (req) => {
      const context: any = {
        switchToHttp: () => ({ getRequest: () => req }),
      };
      try {
        await guard.canActivate(context);
        return 200;
      } catch (error) {
        return (error as HttpException).getStatus();
      }
    },
    strikes: (req) => strikes.forRequest(req) as any,
  };
}

// Controle negativo 1: o bloqueio checado depois dos contadores.
function blockAfterCountersImplementation(usage: MemoryUsage): Implementation {
  const real = realImplementation(usage);
  return {
    ...real,
    guard: async (req) => {
      const hash = expectedHash(expectedIp(req));
      await usage.hit(`ip-min:${hash}:minute`);
      await usage.hit(`ip-day:${hash}:day`);
      await usage.hit("global:day");
      const block = await usage.getBlockStatus(hash, new Date());
      return block.blocked ? 403 : 200;
    },
  };
}

// Controle negativo 2: um log que escreve o IP em texto.
function leakyLogImplementation(usage: MemoryUsage): Implementation {
  const real = realImplementation(usage);
  return {
    ...real,
    strikes: (req) => {
      const inner = real.strikes(req);
      const ip = expectedIp(req);
      if (!inner.options.onAbuseClosed) return inner;
      const onClosed = inner.options.onAbuseClosed;
      return {
        ...inner,
        options: {
          onAbuseClosed: async (closed) => {
            await onClosed(closed);
            console.warn(`Strike de abuso registrado ip=${ip}`);
          },
        },
      };
    },
  };
}

/** Roda a bateria sobre o lote e devolve as violações encontradas. */
async function runBattery(
  build: (usage: MemoryUsage) => Implementation,
  lines: string[],
  options: { failingWarn?: boolean } = {},
): Promise<string[]> {
  const violations: string[] = [];
  const requests = generateRequests();

  for (const [index, req] of requests.entries()) {
    const usage = new MemoryUsage();
    const impl = build(usage);
    const ip = expectedIp(req);
    const hash = expectedHash(ip);
    const label = `#${index} (${JSON.stringify(req).slice(0, 60)})`;
    const known = ip !== "unknown";
    lines.length = 0;

    if (options.failingWarn) {
      (console.warn as jest.Mock).mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });
    }

    // Três encerramentos do mesmo IP, cada um com o ouvinte da sua requisição.
    let lastBlocked = false;
    for (let n = 1; n <= 3; n++) {
      const strikes = impl.strikes(req);
      if (known !== (strikes.options.onAbuseClosed !== undefined)) {
        violations.push(`${label}: ouvinte ${known ? "ausente" : "presente"}`);
      }
      await strikes.options.onAbuseClosed?.(event(n));
      lastBlocked = strikes.blocked();
    }

    const strikeKeys = [...usage.rows.keys()].filter((key) =>
      key.startsWith("abuse-strike:"),
    );
    const blockKeys = [...usage.rows.keys()].filter((key) =>
      key.startsWith("abuse-block:"),
    );
    if (known) {
      if (strikeKeys.length !== 3) violations.push(`${label}: strikes`);
      if (!lastBlocked) violations.push(`${label}: sem bloqueio no 3º strike`);
      if (blockKeys.join() !== `abuse-block:${hash}`) {
        violations.push(`${label}: chave do bloqueio`);
      }
      if (!/^[0-9a-f]{16}$/.test(hash)) violations.push(`${label}: hash`);
      if (
        !options.failingWarn &&
        !lines.some((line) => line.includes(`ipHash=${hash} strikes=3`))
      ) {
        violations.push(`${label}: log do strike sem o hash`);
      }
    } else if (strikeKeys.length + blockKeys.length > 0) {
      violations.push(`${label}: strike com IP desconhecido`);
    }

    // IP que ficou bloqueado: 403 e 0 incrementos.
    if (known) {
      const before = usage.hits.length;
      const status = await impl.guard(req);
      if (status !== 403) violations.push(`${label}: status ${status}`);
      if (usage.hits.length !== before) {
        violations.push(`${label}: contador incrementado com IP bloqueado`);
      }
    }

    // Nenhuma linha de log contém o IP, nem o texto cru nem o aparado.
    const forms = [ip, ip.trim()].filter((form) => form.length >= 7);
    for (const line of lines) {
      if (forms.some((form) => line.includes(form))) {
        violations.push(`${label}: log com o IP`);
      }
    }
  }
  return violations;
}

describe("bloqueio por IP, classe (Regras 10, 11 e 12)", () => {
  const originalEnv = process.env;
  let lines: string[];

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate"] });
    process.env = {
      ...originalEnv,
      DEMO_MODE: "1",
      LLM_API_KEY: "sk-test-classe",
      PINECONE_API_KEY: "pcsk_test_classe",
    };
    delete process.env.ABUSE_STRIKES_TO_BLOCK;
    delete process.env.ABUSE_BLOCK_DAYS;
    lines = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.join(" "));
    };
    jest.spyOn(console, "warn").mockImplementation(capture);
    jest.spyOn(console, "error").mockImplementation(capture);
    jest.spyOn(console, "log").mockImplementation(capture);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    process.env = originalEnv;
  });

  it("o lote tem os 200 IPs hostis, de todas as formas, com semente fixa", () => {
    const requests = generateRequests();
    expect(requests).toHaveLength(CASES);
    expect(generateRequests()).toEqual(requests);
    expect(requests.some((req) => expectedIp(req) === "unknown")).toBe(true);
  });

  it("guard e ouvinte reais passam a bateria inteira", async () => {
    expect(await runBattery(realImplementation, lines)).toEqual([]);
  });

  it("a falha do destino do log não muda o strike nem a resposta", async () => {
    expect(
      await runBattery(realImplementation, lines, { failingWarn: true }),
    ).toEqual([]);
  });

  it("controle negativo: o bloqueio depois dos contadores reprova a bateria", async () => {
    const violations = await runBattery(
      blockAfterCountersImplementation,
      lines,
    );
    expect(violations.some((v) => v.includes("contador incrementado"))).toBe(
      true,
    );
  });

  it("controle negativo: um log que escreve o IP reprova a bateria", async () => {
    const violations = await runBattery(leakyLogImplementation, lines);
    expect(violations.some((v) => v.includes("log com o IP"))).toBe(true);
  });
});
