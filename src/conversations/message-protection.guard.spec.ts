import { HttpException } from "@nestjs/common";
import {
  MessageProtectionGuard,
  getClientIp,
} from "./message-protection.guard";

describe("MessageProtectionGuard", () => {
  const originalEnv = process.env;
  let usage: { hit: jest.Mock; purgeOlderThanDays: jest.Mock };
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
    usage = { hit: jest.fn(), purgeOlderThanDays: jest.fn() };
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

  it("returns 503 when the Pinecone key is missing", async () => {
    delete process.env.PINECONE_API_KEY;
    expect(await status(guard.canActivate(context))).toBe(503);
  });

  it("does not count usage outside demo mode", async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(usage.hit).not.toHaveBeenCalled();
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
