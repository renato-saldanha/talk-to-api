import { HttpException } from "@nestjs/common";
import {
  MessageProtectionGuard,
  getClientIp,
  getClientIpHash,
} from "./message-protection.guard";
import { buildBlockMessage } from "../services/abuse-block";

describe("MessageProtectionGuard", () => {
  const originalEnv = process.env;
  let usage: {
    hit: jest.Mock;
    purgeOlderThanDays: jest.Mock;
    getBlockStatus: jest.Mock;
  };
  let guard: MessageProtectionGuard;

  const context: any = {
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
      }),
    }),
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      OPENAI_API_KEY: "key",
      PINECONE_API_KEY: "pcsk_key",
    };
    delete process.env.DEMO_MODE;
    delete process.env.RATE_LIMIT_DAILY_TOTAL;
    usage = {
      hit: jest.fn(),
      purgeOlderThanDays: jest.fn(),
      getBlockStatus: jest.fn().mockResolvedValue({ blocked: false }),
    };
    delete process.env.CONTACT_EMAIL;
    guard = new MessageProtectionGuard(usage as any);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  async function status(promise: Promise<boolean>): Promise<number> {
    try {
      await promise;
      return 200;
    } catch (error) {
      return (error as HttpException).getStatus();
    }
  }

  it("returns 503 when the LLM key is missing", async () => {
    delete process.env.OPENAI_API_KEY;
    expect(await status(guard.canActivate(context))).toBe(503);
  });

  it("não consulta o bloqueio nem os contadores quando falta a chave do LLM, mesmo em modo demonstração", async () => {
    process.env.DEMO_MODE = "1";
    delete process.env.OPENAI_API_KEY;
    expect(await status(guard.canActivate(context))).toBe(503);
    expect(usage.getBlockStatus).not.toHaveBeenCalled();
    expect(usage.hit).not.toHaveBeenCalled();
  });

  it("não consulta o bloqueio nem os contadores quando falta a chave do Pinecone, mesmo em modo demonstração", async () => {
    process.env.DEMO_MODE = "1";
    delete process.env.PINECONE_API_KEY;
    expect(await status(guard.canActivate(context))).toBe(503);
    expect(usage.getBlockStatus).not.toHaveBeenCalled();
    expect(usage.hit).not.toHaveBeenCalled();
  });

  it("returns 503 when the Pinecone key is missing", async () => {
    delete process.env.PINECONE_API_KEY;
    expect(await status(guard.canActivate(context))).toBe(503);
  });

  it("does not count usage outside demo mode", async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(usage.hit).not.toHaveBeenCalled();
  });

  it("não consulta o bloqueio fora do modo demonstração", async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(usage.getBlockStatus).not.toHaveBeenCalled();
    expect(usage.purgeOlderThanDays).not.toHaveBeenCalled();
  });

  describe("demo mode", () => {
    beforeEach(() => {
      process.env.DEMO_MODE = "1";
    });

    it("allows requests under the limits and purges on the first hit of the day", async () => {
      usage.hit.mockResolvedValue(1);
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(usage.hit).toHaveBeenCalledTimes(3);
      expect(usage.purgeOlderThanDays).toHaveBeenCalledWith(2);
    });

    it("returns 429 above the per-minute IP limit without touching the global counter", async () => {
      usage.hit.mockResolvedValueOnce(7);
      expect(await status(guard.canActivate(context))).toBe(429);
      expect(usage.hit).toHaveBeenCalledTimes(1);
    });

    it("returns 429 above the daily IP limit", async () => {
      usage.hit.mockResolvedValueOnce(1).mockResolvedValueOnce(61);
      expect(await status(guard.canActivate(context))).toBe(429);
    });

    it("returns 503 above the global daily limit", async () => {
      process.env.RATE_LIMIT_DAILY_TOTAL = "10";
      usage.hit
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(11);
      expect(await status(guard.canActivate(context))).toBe(503);
    });
  });

  describe("IP bloqueado (Regra 11)", () => {
    const blockedAt = new Date("2026-12-09T13:00:00.000Z");

    beforeEach(() => {
      process.env.DEMO_MODE = "1";
      usage.getBlockStatus.mockResolvedValue({
        blocked: true,
        blockedAt,
        days: 7,
      });
    });

    it("responde 403 com a mensagem de bloqueio, sem incrementar nenhum contador e sem limpar", async () => {
      process.env.CONTACT_EMAIL = "contato@example.com";

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        status: 403,
        response: buildBlockMessage(),
      });
      expect(usage.hit).not.toHaveBeenCalled();
      expect(usage.purgeOlderThanDays).not.toHaveBeenCalled();
    });

    it("responde 403 e não 429 mesmo com o contador por minuto estourado", async () => {
      usage.hit.mockResolvedValue(99);

      expect(await status(guard.canActivate(context))).toBe(403);
      expect(usage.hit).not.toHaveBeenCalled();
    });

    it("consulta o bloqueio do hash do IP com o relógio do guard", async () => {
      await guard.canActivate(context).catch(() => undefined);

      expect(usage.getBlockStatus).toHaveBeenCalledTimes(1);
      const [ipHash, now] = usage.getBlockStatus.mock.calls[0];
      expect(ipHash).toBe(getClientIpHash(context.switchToHttp().getRequest()));
      expect(now).toBeInstanceOf(Date);
    });
  });

  describe("IP livre", () => {
    beforeEach(() => {
      process.env.DEMO_MODE = "1";
      usage.hit.mockResolvedValue(1);
    });

    it("consulta o bloqueio antes de qualquer contador e segue para os contadores", async () => {
      await expect(guard.canActivate(context)).resolves.toBe(true);

      expect(usage.getBlockStatus).toHaveBeenCalledTimes(1);
      expect(usage.hit).toHaveBeenCalledTimes(3);
      expect(usage.getBlockStatus.mock.invocationCallOrder[0]).toBeLessThan(
        usage.hit.mock.invocationCallOrder[0],
      );
    });

    it("falha fechado: a leitura do bloqueio que falha rejeita sem incrementar contador", async () => {
      usage.getBlockStatus.mockRejectedValue(new Error("falha do banco"));

      await expect(guard.canActivate(context)).rejects.toThrow(
        "falha do banco",
      );
      expect(usage.hit).not.toHaveBeenCalled();
    });
  });

  describe("getClientIpHash", () => {
    // Valores calculados à parte com SHA-256 (contrato da F04, API-LOG-01 e API-DEMO-02).
    it.each([
      [{ headers: { "x-real-ip": "203.0.113.91" } }, "5cb361bde8cc20be"],
      [
        { headers: { "x-forwarded-for": "203.0.113.92, 10.0.0.1" } },
        "9d0fbf05eaf118e1",
      ],
      [{ headers: { "x-real-ip": "2001:db8::93" } }, "433147e10fef1b03"],
      [{ headers: { "x-forwarded-for": "2001:db8::94" } }, "2ef01e92c298d426"],
      [
        {
          headers: {
            "x-real-ip": "203.0.113.95",
            "x-forwarded-for": "203.0.113.96",
          },
        },
        "c7289a42a3694032",
      ],
      [{ headers: {} }, "b23a6a8439c0dde5"],
    ])("o hash de %j é %s", (req, expected) => {
      expect(getClientIpHash(req)).toBe(expected);
    });
  });

  describe("getClientIp", () => {
    it("prefers x-real-ip, then x-forwarded-for, then req.ip", () => {
      expect(getClientIp({ headers: { "x-real-ip": "1.1.1.1" } })).toBe(
        "1.1.1.1",
      );
      expect(
        getClientIp({ headers: { "x-forwarded-for": "2.2.2.2, 3.3.3.3" } }),
      ).toBe("2.2.2.2");
      expect(getClientIp({ headers: {}, ip: "4.4.4.4" })).toBe("4.4.4.4");
      expect(getClientIp({ headers: {} })).toBe("unknown");
    });
  });
});
