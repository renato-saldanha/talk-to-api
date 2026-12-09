import { FunnelStep } from "@prisma/client";
import { AbuseStrikeService } from "./abuse-strike.service";
import { AbuseClosedEvent } from "./abuse-closure";

// Hash de 203.0.113.11, calculado à parte (contrato da F04, API-STRIKE-01).
const IP = "203.0.113.11";
const HASH = "16306f61c07cc133";
const FINISHED_AT = new Date("2026-12-09T14:00:00.000Z");

const event: AbuseClosedEvent = {
  conversationId: "conv-1",
  finishedAt: FINISHED_AT,
  funnelStep: FunnelStep.collect_name,
  rule: "repetition",
  streak: 3,
};

describe("AbuseStrikeService", () => {
  const originalEnv = process.env;
  let usage: { recordStrike: jest.Mock };
  let service: AbuseStrikeService;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  const request = (headers: Record<string, string> = { "x-real-ip": IP }) => ({
    headers,
  });

  beforeEach(() => {
    process.env = { ...originalEnv, DEMO_MODE: "1" };
    delete process.env.ABUSE_BLOCK_DAYS;
    usage = {
      recordStrike: jest.fn().mockResolvedValue({ strikes: 1, blocked: false }),
    };
    service = new AbuseStrikeService(usage as any);
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe("sem ouvinte", () => {
    it("não cria ouvinte sem DEMO_MODE=1 (Regra 12)", () => {
      delete process.env.DEMO_MODE;
      const { options, blocked } = service.forRequest(request());

      expect(options.onAbuseClosed).toBeUndefined();
      expect(blocked()).toBe(false);
    });

    it("não cria ouvinte com DEMO_MODE diferente de 1", () => {
      process.env.DEMO_MODE = "true";

      expect(
        service.forRequest(request()).options.onAbuseClosed,
      ).toBeUndefined();
    });

    it("não cria ouvinte com IP unknown (Regra 12)", () => {
      const { options } = service.forRequest(request({}));

      expect(options.onAbuseClosed).toBeUndefined();
    });
  });

  describe("com ouvinte", () => {
    it("registra o strike com o hash, o id e o momento do evento", async () => {
      const { options } = service.forRequest(request());

      await options.onAbuseClosed!(event);

      expect(usage.recordStrike).toHaveBeenCalledTimes(1);
      expect(usage.recordStrike).toHaveBeenCalledWith(
        HASH,
        "conv-1",
        FINISHED_AT,
      );
    });

    it("escreve o log do strike só com hash, número e id da conversa", async () => {
      usage.recordStrike.mockResolvedValue({ strikes: 2, blocked: false });
      const { options } = service.forRequest(request());

      await options.onAbuseClosed!(event);

      expect(warnSpy.mock.calls).toEqual([
        [
          `Strike de abuso registrado ipHash=${HASH} strikes=2 conversationId=conv-1`,
        ],
      ]);
    });

    it("blocked() é falso até o evento e depois reflete o retorno", async () => {
      usage.recordStrike.mockResolvedValue({ strikes: 3, blocked: true });
      const { options, blocked } = service.forRequest(request());
      expect(blocked()).toBe(false);

      await options.onAbuseClosed!(event);

      expect(blocked()).toBe(true);
    });

    it("escreve o log do bloqueio com o momento e a duração quando bloqueia", async () => {
      process.env.ABUSE_BLOCK_DAYS = "2";
      usage.recordStrike.mockResolvedValue({ strikes: 3, blocked: true });
      const { options } = service.forRequest(request());

      await options.onAbuseClosed!(event);

      expect(warnSpy.mock.calls).toEqual([
        [
          `Strike de abuso registrado ipHash=${HASH} strikes=3 conversationId=conv-1`,
        ],
        [
          `IP bloqueado por abuso ipHash=${HASH} blockedAt=2026-12-09T14:00:00.000Z days=2`,
        ],
      ]);
    });

    it("falha ao gravar o strike: console.error com hash e id, sem bloqueio e sem propagar", async () => {
      usage.recordStrike.mockRejectedValue(
        new Error(`falha do banco para ${IP}`),
      );
      const { options, blocked } = service.forRequest(request());

      await expect(options.onAbuseClosed!(event)).resolves.toBeUndefined();

      expect(blocked()).toBe(false);
      expect(errorSpy.mock.calls).toEqual([
        [
          `Falha ao registrar o strike de abuso ipHash=${HASH} conversationId=conv-1`,
        ],
      ]);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("console.warn que lança não muda blocked() nem propaga", async () => {
      usage.recordStrike.mockResolvedValue({ strikes: 3, blocked: true });
      warnSpy.mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });
      const { options, blocked } = service.forRequest(request());

      await expect(options.onAbuseClosed!(event)).resolves.toBeUndefined();

      expect(blocked()).toBe(true);
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("console.error que lança não propaga na falha da gravação", async () => {
      usage.recordStrike.mockRejectedValue(new Error("falha do banco"));
      errorSpy.mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });
      const { options, blocked } = service.forRequest(request());

      await expect(options.onAbuseClosed!(event)).resolves.toBeUndefined();
      expect(blocked()).toBe(false);
    });

    it("nenhuma linha de log contém o IP em texto (Regra 10)", async () => {
      usage.recordStrike.mockResolvedValue({ strikes: 3, blocked: true });
      const { options } = service.forRequest(request());
      await options.onAbuseClosed!(event);
      usage.recordStrike.mockRejectedValue(new Error(`erro com ${IP}`));
      await options.onAbuseClosed!(event);

      const lines = [...warnSpy.mock.calls, ...errorSpy.mock.calls].map(
        (call) => call.join(" "),
      );
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.some((line) => line.includes(IP))).toBe(false);
    });

    it("cada requisição tem o próprio estado de bloqueio", async () => {
      usage.recordStrike.mockResolvedValue({ strikes: 3, blocked: true });
      const first = service.forRequest(request());
      const second = service.forRequest(request());

      await first.options.onAbuseClosed!(event);

      expect(first.blocked()).toBe(true);
      expect(second.blocked()).toBe(false);
    });
  });
});
