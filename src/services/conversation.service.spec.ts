import { Test, TestingModule } from "@nestjs/testing";
import { ConversationService } from "./conversation.service";
import { PrismaService } from "../core/prisma/prisma.service";
import { SessionService } from "./session.service";
import { Status, FunnelStep } from "@prisma/client";
import { ABUSE_FAREWELL_MESSAGE } from "../conversations/abuse-closure";

describe("ConversationService", () => {
  let service: ConversationService;
  let prismaService: PrismaService;
  let sessionService: SessionService;

  const mockConversation = {
    id: "1",
    phoneNumber: "5511999999999",
    status: Status.active,
    funnelStep: FunnelStep.collect_name,
    lastActivity: new Date(),
    createdAt: new Date(),
    finishedAt: null,
    name: null,
    age: null,
    birthDate: null,
    purchaseReason: null,
    qualified: null,
    badStreak: 0,
    noProgressTurns: 0,
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ConversationService,
        {
          provide: PrismaService,
          useValue: {
            conversation: {
              findUnique: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              updateMany: jest.fn(),
            },
            message: {
              create: jest.fn(),
              findMany: jest.fn(),
            },
            $transaction: jest.fn(),
          },
        },
        {
          provide: SessionService,
          useValue: {
            isExpired: jest.fn().mockReturnValue(false),
          },
        },
      ],
    }).compile();

    service = module.get<ConversationService>(ConversationService);
    prismaService = module.get<PrismaService>(PrismaService);
    sessionService = module.get<SessionService>(SessionService);
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  it("should create new conversation when not found", async () => {
    jest
      .spyOn(prismaService.conversation, "findUnique")
      .mockResolvedValue(null);
    jest
      .spyOn(prismaService.conversation, "create")
      .mockResolvedValue(mockConversation);

    const result = await service.findOrCreateConversation("5511999999999");

    expect(result).toEqual(mockConversation);
    expect(prismaService.conversation.create).toHaveBeenCalled();
  });

  it("should return existing conversation when found", async () => {
    jest
      .spyOn(prismaService.conversation, "findUnique")
      .mockResolvedValue(mockConversation);

    const result = await service.findOrCreateConversation("5511999999999");

    expect(result).toEqual(mockConversation);
    expect(prismaService.conversation.create).not.toHaveBeenCalled();
  });

  it("should update expired conversation", async () => {
    const expiredConversation = { ...mockConversation, status: Status.active };
    const updatedConversation = {
      ...expiredConversation,
      status: Status.expired,
    };

    jest
      .spyOn(prismaService.conversation, "findUnique")
      .mockResolvedValue(expiredConversation);
    jest.spyOn(sessionService, "isExpired").mockReturnValue(true);
    jest
      .spyOn(prismaService.conversation, "update")
      .mockResolvedValue(updatedConversation);

    const result = await service.findOrCreateConversation("5511999999999");

    expect(result.status).toBe(Status.expired);
    expect(prismaService.conversation.update).toHaveBeenCalled();
  });

  it("should update conversation", async () => {
    const updateData = {
      name: "John",
      funnelStep: FunnelStep.collect_age,
    };
    const updated = { ...mockConversation, ...updateData };

    jest.spyOn(prismaService.conversation, "update").mockResolvedValue(updated);

    const result = await service.updateConversation(
      "5511999999999",
      updateData,
    );

    expect(result).toEqual(updated);
    expect(prismaService.conversation.update).toHaveBeenCalled();
  });

  it("should get conversation status", async () => {
    const conversationWithData = {
      ...mockConversation,
      name: "John",
      age: 35,
      birthDate: null,
      purchaseReason: "Quero sair do aluguel",
    };

    jest
      .spyOn(prismaService.conversation, "findUnique")
      .mockResolvedValue(conversationWithData);

    const result = await service.getConversationStatus("5511999999999");

    expect(result).toEqual({
      phoneNumber: "5511999999999",
      status: Status.active,
      funnelStep: FunnelStep.collect_name,
      variables: {
        name: "John",
        age: 35,
        purchaseReason: "Quero sair do aluguel",
      },
    });
  });

  it("should return null for non-existent conversation", async () => {
    jest
      .spyOn(prismaService.conversation, "findUnique")
      .mockResolvedValue(null);

    const result = await service.getConversationStatus("5511999999999");

    expect(result).toBeNull();
  });

  it("should create message", async () => {
    const mockMessage = {
      id: "1",
      conversationId: "1",
      role: "user",
      content: "Hello",
      timestamp: new Date(),
    };

    jest.spyOn(prismaService.message, "create").mockResolvedValue(mockMessage);

    const result = await service.createMessage("1", "user", "Hello");

    expect(result).toEqual(mockMessage);
    expect(prismaService.message.create).toHaveBeenCalled();
  });

  it("should get messages", async () => {
    const mockMessages = [
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Hello",
        timestamp: new Date(),
      },
    ];

    jest
      .spyOn(prismaService.message, "findMany")
      .mockResolvedValue(mockMessages);

    const result = await service.getMessages("1");

    expect(result).toEqual(mockMessages);
    expect(prismaService.message.findMany).toHaveBeenCalled();
  });

  describe("closeForAbuse", () => {
    const finishedAt = new Date("2026-12-04T12:00:00.000Z");

    const mockTransaction = (updateManyCount: number) => {
      const tx = {
        conversation: {
          updateMany: jest.fn().mockResolvedValue({ count: updateManyCount }),
        },
        message: { create: jest.fn().mockResolvedValue({}) },
      };
      (prismaService.$transaction as jest.Mock).mockImplementation(
        async (callback: (client: typeof tx) => Promise<boolean>) =>
          callback(tx),
      );
      return tx;
    };

    it("closes for abuse in a single transaction", async () => {
      const tx = mockTransaction(1);

      const closed = await service.closeForAbuse(
        "1",
        3,
        finishedAt,
        ABUSE_FAREWELL_MESSAGE,
      );

      expect(closed).toBe(true);
      expect(prismaService.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.conversation.updateMany).toHaveBeenCalledWith({
        where: { id: "1", status: Status.active },
        data: {
          status: Status.abuse,
          badStreak: 3,
          finishedAt,
          lastActivity: finishedAt,
        },
      });
      expect(tx.message.create).toHaveBeenCalledWith({
        data: {
          conversationId: "1",
          role: "assistant",
          content: ABUSE_FAREWELL_MESSAGE,
        },
      });
    });

    it("records the no-progress counter in the same transaction when given", async () => {
      const tx = mockTransaction(1);

      await service.closeForAbuse(
        "1",
        1,
        finishedAt,
        ABUSE_FAREWELL_MESSAGE,
        6,
      );

      expect(tx.conversation.updateMany).toHaveBeenCalledWith({
        where: { id: "1", status: Status.active },
        data: {
          status: Status.abuse,
          badStreak: 1,
          noProgressTurns: 6,
          finishedAt,
          lastActivity: finishedAt,
        },
      });
    });

    it("does not write the farewell when the conversation is no longer active", async () => {
      const tx = mockTransaction(0);

      const closed = await service.closeForAbuse(
        "1",
        3,
        finishedAt,
        ABUSE_FAREWELL_MESSAGE,
      );

      expect(closed).toBe(false);
      expect(tx.message.create).not.toHaveBeenCalled();
    });

    it("propagates a failure of the transaction", async () => {
      (prismaService.$transaction as jest.Mock).mockRejectedValue(
        new Error("falha do banco"),
      );

      await expect(
        service.closeForAbuse("1", 3, finishedAt, ABUSE_FAREWELL_MESSAGE),
      ).rejects.toThrow("falha do banco");
    });
  });

  it("should pass the streak increment to the update", async () => {
    jest
      .spyOn(prismaService.conversation, "update")
      .mockResolvedValue(mockConversation);

    await service.updateConversation("5511999999999", {
      badStreak: { increment: 1 },
    });

    expect(prismaService.conversation.update).toHaveBeenCalledWith({
      where: { phoneNumber: "5511999999999" },
      data: { badStreak: { increment: 1 }, lastActivity: expect.any(Date) },
    });
  });

  it.each([[0], [{ increment: 1 }]])(
    "passes the no-progress counter %p to the update",
    async (noProgressTurns) => {
      jest
        .spyOn(prismaService.conversation, "update")
        .mockResolvedValue(mockConversation);

      await service.updateConversation("5511999999999", { noProgressTurns });

      expect(prismaService.conversation.update).toHaveBeenCalledWith({
        where: { phoneNumber: "5511999999999" },
        data: { noProgressTurns, lastActivity: expect.any(Date) },
      });
    },
  );

  it("should not expire an abuse conversation", async () => {
    const old = new Date(Date.now() - 20 * 60 * 1000);
    (sessionService.isExpired as jest.Mock).mockReturnValue(true);
    jest.spyOn(prismaService.conversation, "findUnique").mockResolvedValue({
      ...mockConversation,
      status: Status.abuse,
      lastActivity: old,
    });

    const found = await service.findOrCreateConversation("5511999999999");
    const status = await service.getConversationStatus("5511999999999");

    expect(found.status).toBe(Status.abuse);
    expect(status?.status).toBe(Status.abuse);
    expect(prismaService.conversation.update).not.toHaveBeenCalled();
  });
});
