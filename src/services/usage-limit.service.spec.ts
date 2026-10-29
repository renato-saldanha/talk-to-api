import { UsageLimitService } from "./usage-limit.service";

describe("UsageLimitService", () => {
  it("increments a counter atomically and returns the new value", async () => {
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ count: 3 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const service = new UsageLimitService(prisma);

    await expect(service.hit("global:2026-10-28")).resolves.toBe(3);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("purges old counters", async () => {
    const prisma: any = {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const service = new UsageLimitService(prisma);

    await service.purgeOlderThanDays(2);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
