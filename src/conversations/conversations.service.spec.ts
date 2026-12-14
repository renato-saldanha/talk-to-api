import { Test, TestingModule } from "@nestjs/testing";
import { HttpStatus } from "@nestjs/common";
import {
  ConversationsService,
  MSG_CONVERSATION_EXPIRED,
  MSG_CONVERSATION_FINISHED,
} from "./conversations.service";
import { ConversationService } from "../services/conversation.service";
import { LangGraphAgentService } from "../agents/langgraph-agent.service";
import { Status, FunnelStep } from "@prisma/client";
import { ABUSE_FAREWELL_MESSAGE } from "./abuse-closure";

describe("ConversationsService", () => {
  let service: ConversationsService;
  let conversationService: ConversationService;
  let langGraphAgent: LangGraphAgentService;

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
        ConversationsService,
        {
          provide: ConversationService,
          useValue: {
            findOrCreateConversation: jest.fn(),
            createMessage: jest.fn(),
            getMessages: jest.fn(),
            updateConversation: jest.fn(),
            closeForAbuse: jest.fn(),
            getConversationStatus: jest.fn(),
          },
        },
        {
          provide: LangGraphAgentService,
          useValue: {
            processMessage: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ConversationsService>(ConversationsService);
    conversationService = module.get<ConversationService>(ConversationService);
    langGraphAgent = module.get<LangGraphAgentService>(LangGraphAgentService);
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  it("should process message successfully", async () => {
    const agentState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
      response: "What is your birth date?",
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(mockConversation);
    jest
      .spyOn(conversationService, "createMessage")
      .mockResolvedValue({} as any);
    jest.spyOn(conversationService, "getMessages").mockResolvedValue([
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Hello",
        timestamp: new Date(),
      },
    ] as any);
    jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue(agentState);
    jest.spyOn(conversationService, "updateConversation").mockResolvedValue({
      ...mockConversation,
      name: "John",
      funnelStep: FunnelStep.collect_age,
    });

    const result = await service.processMessage("5511999999999", "Hello");

    expect(result.type).toBe("text");
    expect(result.content).toBe("What is your birth date?");
    expect(result.conversation.phoneNumber).toBe("5511999999999");
  });

  it("should reject an expired conversation with 410 without saving the message", async () => {
    const expiredConversation = { ...mockConversation, status: Status.expired };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(expiredConversation);

    await expect(
      service.processMessage("5511999999999", "Hello"),
    ).rejects.toMatchObject({
      status: HttpStatus.GONE,
      message: MSG_CONVERSATION_EXPIRED,
    });
    expect(conversationService.createMessage).not.toHaveBeenCalled();
  });

  it("should verify expiration after 15 minutes", async () => {
    const oldDate = new Date(Date.now() - 16 * 60 * 1000);
    const expiredConversation = {
      ...mockConversation,
      lastActivity: oldDate,
      status: Status.expired,
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(expiredConversation);

    await expect(
      service.processMessage("5511999999999", "Hello"),
    ).rejects.toMatchObject({ status: HttpStatus.GONE });
  });

  it.each([Status.qualified, Status.rejected, Status.abuse])(
    "should reject a %s conversation with 409 without saving the message",
    async (status) => {
      jest
        .spyOn(conversationService, "findOrCreateConversation")
        .mockResolvedValue({ ...mockConversation, status });

      await expect(
        service.processMessage("5511999999999", "Hello"),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        message: MSG_CONVERSATION_FINISHED,
      });
      expect(conversationService.createMessage).not.toHaveBeenCalled();
    },
  );

  it("should get status", async () => {
    const status = {
      phoneNumber: "5511999999999",
      status: Status.active,
      funnelStep: FunnelStep.collect_name,
      variables: {
        name: undefined,
        age: undefined,
        purchaseReason: undefined,
      },
    };

    jest
      .spyOn(conversationService, "getConversationStatus")
      .mockResolvedValue(status);

    const result = await service.getStatus("5511999999999");

    expect(result).toEqual(status);
  });

  it("should update lastActivity when processing message", async () => {
    const agentState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
      response: "Response",
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(mockConversation);
    jest
      .spyOn(conversationService, "createMessage")
      .mockResolvedValue({} as any);
    jest.spyOn(conversationService, "getMessages").mockResolvedValue([
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Hello",
        timestamp: new Date(),
      },
    ] as any);
    jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue(agentState);
    jest.spyOn(conversationService, "updateConversation").mockResolvedValue({
      ...mockConversation,
      name: "John",
    });

    await service.processMessage("5511999999999", "Hello");

    expect(conversationService.updateConversation).toHaveBeenCalled();
  });

  it("should persist conversation to database", async () => {
    const agentState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_age,
      response: "Response",
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(mockConversation);
    jest
      .spyOn(conversationService, "createMessage")
      .mockResolvedValue({} as any);
    jest.spyOn(conversationService, "getMessages").mockResolvedValue([
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Hello",
        timestamp: new Date(),
      },
    ] as any);
    jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue(agentState);
    jest.spyOn(conversationService, "updateConversation").mockResolvedValue({
      ...mockConversation,
      name: "John",
    });

    await service.processMessage("5511999999999", "Hello");

    expect(conversationService.createMessage).toHaveBeenCalledTimes(2);
    expect(conversationService.updateConversation).toHaveBeenCalled();
  });

  it("should return formatted response", async () => {
    const agentState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_purchase_reason,
      response: "What is your reason?",
    };

    const updatedConversation = {
      ...mockConversation,
      name: "John",
      age: 35,
      birthDate: null,
      funnelStep: FunnelStep.collect_purchase_reason,
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValueOnce(mockConversation)
      .mockResolvedValueOnce(updatedConversation);
    jest
      .spyOn(conversationService, "createMessage")
      .mockResolvedValue({} as any);
    jest.spyOn(conversationService, "getMessages").mockResolvedValue([
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Hello",
        timestamp: new Date(),
      },
    ] as any);
    jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue(agentState);
    jest
      .spyOn(conversationService, "updateConversation")
      .mockResolvedValue(updatedConversation);

    const result = await service.processMessage("5511999999999", "Hello");

    expect(result).toHaveProperty("type", "text");
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("conversation");
    expect(result.conversation).toHaveProperty("phoneNumber");
    expect(result.conversation).toHaveProperty("status");
    expect(result.conversation).toHaveProperty("funnelStep");
    expect(result.conversation).toHaveProperty("variables");
  });

  it("should handle error and return error message", async () => {
    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockRejectedValue(new Error("Database error"));

    await expect(
      service.processMessage("5511999999999", "Hello"),
    ).rejects.toThrow();
  });

  it("should update status to qualified when funnelStep is qualified", async () => {
    const agentState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Sair do aluguel",
      qualified: true,
      funnelStep: FunnelStep.qualified,
      response: "Congratulations!",
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(mockConversation);
    jest
      .spyOn(conversationService, "createMessage")
      .mockResolvedValue({} as any);
    jest.spyOn(conversationService, "getMessages").mockResolvedValue([
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Quero sair do aluguel",
        timestamp: new Date(),
      },
    ] as any);
    jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue(agentState);
    jest.spyOn(conversationService, "updateConversation").mockResolvedValue({
      ...mockConversation,
      status: Status.qualified,
      funnelStep: FunnelStep.qualified,
    });

    await service.processMessage("5511999999999", "Quero sair do aluguel");

    expect(conversationService.updateConversation).toHaveBeenCalledWith(
      "5511999999999",
      expect.objectContaining({
        status: Status.qualified,
        funnelStep: FunnelStep.qualified,
        finishedAt: expect.any(Date),
      }),
    );
  });

  it("should update status to rejected when funnelStep is rejected", async () => {
    const agentState = {
      phoneNumber: "5511999999999",
      messages: [],
      name: "John",
      age: 35,
      purchaseReason: "Curiosidade",
      qualified: false,
      funnelStep: FunnelStep.rejected,
      response: "Sorry",
    };

    jest
      .spyOn(conversationService, "findOrCreateConversation")
      .mockResolvedValue(mockConversation);
    jest
      .spyOn(conversationService, "createMessage")
      .mockResolvedValue({} as any);
    jest.spyOn(conversationService, "getMessages").mockResolvedValue([
      {
        id: "1",
        conversationId: "1",
        role: "user",
        content: "Só pesquisando",
        timestamp: new Date(),
      },
    ] as any);
    jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue(agentState);
    jest.spyOn(conversationService, "updateConversation").mockResolvedValue({
      ...mockConversation,
      status: Status.rejected,
      funnelStep: FunnelStep.rejected,
    });

    await service.processMessage("5511999999999", "Só pesquisando");

    expect(conversationService.updateConversation).toHaveBeenCalledWith(
      "5511999999999",
      expect.objectContaining({
        status: Status.rejected,
        funnelStep: FunnelStep.rejected,
        finishedAt: expect.any(Date),
      }),
    );
  });

  describe("abuse streak", () => {
    const originalLimit = process.env.ABUSE_BAD_STREAK;
    let warnSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
      delete process.env.ABUSE_BAD_STREAK;
      warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      errorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
      if (originalLimit === undefined) {
        delete process.env.ABUSE_BAD_STREAK;
      } else {
        process.env.ABUSE_BAD_STREAK = originalLimit;
      }
    });

    // O último item de `leadMessages` é a mensagem do turno; as anteriores já
    // estão no histórico, intercaladas com respostas do assistente.
    const setup = (options: {
      leadMessages: string[];
      badStreak: number;
      funnelStep?: FunnelStep;
      agentFunnelStep?: FunnelStep;
    }) => {
      const funnelStep =
        options.funnelStep ?? FunnelStep.collect_purchase_reason;
      const conversation = {
        ...mockConversation,
        name: "Renato",
        age: 35,
        funnelStep,
        badStreak: options.badStreak,
      };
      const history: Array<{ id: string; role: string; content: string }> = [];
      options.leadMessages.forEach((content, i) => {
        history.push({ id: `u${i}`, role: "user", content });
        if (i < options.leadMessages.length - 1) {
          history.push({ id: `a${i}`, role: "assistant", content: "ok" });
        }
      });
      const currentId = `u${options.leadMessages.length - 1}`;

      jest
        .spyOn(conversationService, "findOrCreateConversation")
        .mockResolvedValue(conversation);
      jest
        .spyOn(conversationService, "createMessage")
        .mockResolvedValue({ id: currentId } as any);
      jest
        .spyOn(conversationService, "getMessages")
        .mockResolvedValue(history as any);
      jest.spyOn(conversationService, "closeForAbuse").mockResolvedValue(true);
      jest
        .spyOn(conversationService, "updateConversation")
        .mockResolvedValue(conversation);
      jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue({
        phoneNumber: "5511999999999",
        messages: [],
        name: "Renato",
        age: 35,
        purchaseReason: null,
        qualified: null,
        funnelStep: options.agentFunnelStep ?? funnelStep,
        response: "Resposta do agente.",
      } as any);
    };

    const lastUpdate = () =>
      (conversationService.updateConversation as jest.Mock).mock.calls.at(
        -1,
      )[1];

    it("closes the registered case on the 5th message without calling the agent", async () => {
      setup({
        leadMessages: ["Renato", "35", "35", "35", "35"],
        badStreak: 2,
      });

      const result = await service.processMessage("5511999999999", "35");

      expect(conversationService.closeForAbuse).toHaveBeenCalledWith(
        "1",
        3,
        expect.any(Date),
        ABUSE_FAREWELL_MESSAGE,
      );
      expect(langGraphAgent.processMessage).not.toHaveBeenCalled();
      expect(conversationService.updateConversation).not.toHaveBeenCalled();
      expect(result).toEqual({
        type: "text",
        content: ABUSE_FAREWELL_MESSAGE,
        conversation: {
          phoneNumber: "5511999999999",
          status: Status.abuse,
          funnelStep: FunnelStep.collect_purchase_reason,
          variables: {
            name: "Renato",
            age: 35,
            purchaseReason: undefined,
          },
        },
      });
    });

    it("closes the mixed sequence on the third bad message", async () => {
      setup({
        leadMessages: ["Renato", "35", "35", "😀", "35"],
        badStreak: 2,
      });

      await service.processMessage("5511999999999", "35");

      expect(conversationService.closeForAbuse).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain("rule=repetition streak=3");
    });

    it("closes after three no_text messages", async () => {
      setup({
        leadMessages: ["Renato", "35", "😀", "👍👍👍", "(*&%"],
        badStreak: 2,
      });

      await service.processMessage("5511999999999", "(*&%");

      expect(conversationService.closeForAbuse).toHaveBeenCalledTimes(1);
      expect(langGraphAgent.processMessage).not.toHaveBeenCalled();
      expect(warnSpy.mock.calls[0][0]).toContain("rule=no_text streak=3");
    });

    it("increments the streak for a bad message below the limit", async () => {
      setup({ leadMessages: ["Renato", "35", "35"], badStreak: 0 });

      const result = await service.processMessage("5511999999999", "35");

      expect(langGraphAgent.processMessage).toHaveBeenCalledTimes(1);
      expect(lastUpdate()).toEqual(
        expect.objectContaining({ badStreak: { increment: 1 } }),
      );
      expect(conversationService.closeForAbuse).not.toHaveBeenCalled();
      expect(result.content).toBe("Resposta do agente.");
    });

    it("resets the streak for a valid message", async () => {
      setup({
        leadMessages: ["Renato", "35", "35", "35", "Quero entender melhor"],
        badStreak: 2,
      });

      await service.processMessage("5511999999999", "Quero entender melhor");

      expect(lastUpdate()).toEqual(expect.objectContaining({ badStreak: 0 }));
      expect(conversationService.closeForAbuse).not.toHaveBeenCalled();
    });

    it("resets the streak when the funnel step changes", async () => {
      setup({
        leadMessages: ["Renato", "35", "35"],
        badStreak: 1,
        funnelStep: FunnelStep.collect_age,
        agentFunnelStep: FunnelStep.collect_purchase_reason,
      });

      await service.processMessage("5511999999999", "35");

      expect(lastUpdate()).toEqual(expect.objectContaining({ badStreak: 0 }));
    });

    it("resets the streak when a bad message completes the funnel", async () => {
      setup({
        leadMessages: ["Renato", "Tenho 35", "Tenho 35"],
        badStreak: 1,
        agentFunnelStep: FunnelStep.qualified,
      });

      await service.processMessage("5511999999999", "Tenho 35");

      expect(lastUpdate()).toEqual(
        expect.objectContaining({ badStreak: 0, status: Status.qualified }),
      );
    });

    it.each([
      ["5", 2, false],
      ["5", 4, true],
      ["abc", 2, true],
      ["0", 2, true],
    ])(
      "honors ABUSE_BAD_STREAK=%s with streak %d (closes: %s)",
      async (limit, badStreak, closes) => {
        process.env.ABUSE_BAD_STREAK = limit;
        setup({ leadMessages: ["Renato", "35", "35"], badStreak });

        await service.processMessage("5511999999999", "35");

        expect(
          (conversationService.closeForAbuse as jest.Mock).mock.calls.length,
        ).toBe(closes ? 1 : 0);
        expect(
          (langGraphAgent.processMessage as jest.Mock).mock.calls.length,
        ).toBe(closes ? 0 : 1);
      },
    );

    it("does not save the streak when the provider fails", async () => {
      setup({ leadMessages: ["Renato", "35", "35"], badStreak: 1 });
      jest
        .spyOn(langGraphAgent, "processMessage")
        .mockRejectedValue({ status: 429 });

      await expect(
        service.processMessage("5511999999999", "35"),
      ).rejects.toEqual({ status: 429 });
      expect(conversationService.updateConversation).not.toHaveBeenCalled();
    });

    it("propagates a database failure on closure without calling the agent", async () => {
      setup({ leadMessages: ["Renato", "35", "35"], badStreak: 2 });
      jest
        .spyOn(conversationService, "closeForAbuse")
        .mockRejectedValue(new Error("falha do banco"));
      const onAbuseClosed = jest.fn();

      await expect(
        service.processMessage("5511999999999", "35", { onAbuseClosed }),
      ).rejects.toThrow("falha do banco");
      expect(langGraphAgent.processMessage).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(onAbuseClosed).not.toHaveBeenCalled();
    });

    it("answers 409 when the conversation was closed concurrently", async () => {
      setup({ leadMessages: ["Renato", "35", "35"], badStreak: 2 });
      jest.spyOn(conversationService, "closeForAbuse").mockResolvedValue(false);
      const onAbuseClosed = jest.fn();

      await expect(
        service.processMessage("5511999999999", "35", { onAbuseClosed }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        message: MSG_CONVERSATION_FINISHED,
      });
      expect(onAbuseClosed).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(langGraphAgent.processMessage).not.toHaveBeenCalled();
    });

    it("logs one warning without message content", async () => {
      setup({
        leadMessages: [
          "Renato",
          "35",
          "Ainda estou pensando",
          "Ainda estou pensando",
          "Ainda estou pensando",
        ],
        badStreak: 2,
      });

      await service.processMessage("5511999999999", "Ainda estou pensando");

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        "Conversa encerrada por abuso conversationId=1 funnelStep=collect_purchase_reason rule=repetition streak=3",
      );
      const logged = JSON.stringify([
        ...warnSpy.mock.calls,
        ...errorSpy.mock.calls,
      ]);
      expect(logged).not.toContain("Ainda estou pensando");
      expect(logged).not.toContain("Renato");
    });

    it("notifies the abuse listener once", async () => {
      setup({ leadMessages: ["Renato", "35", "35", "35"], badStreak: 2 });
      const onAbuseClosed = jest.fn();

      await service.processMessage("5511999999999", "35", { onAbuseClosed });

      const finishedAt = (conversationService.closeForAbuse as jest.Mock).mock
        .calls[0][2];
      expect(onAbuseClosed).toHaveBeenCalledTimes(1);
      expect(onAbuseClosed).toHaveBeenCalledWith({
        conversationId: "1",
        finishedAt,
        funnelStep: FunnelStep.collect_purchase_reason,
        rule: "repetition",
        streak: 3,
      });
    });

    it("does not notify the listener below the limit", async () => {
      setup({ leadMessages: ["Renato", "35", "35"], badStreak: 0 });
      const onAbuseClosed = jest.fn();

      await service.processMessage("5511999999999", "35", { onAbuseClosed });

      expect(onAbuseClosed).not.toHaveBeenCalled();
    });

    it("keeps the closure when the listener throws", async () => {
      setup({ leadMessages: ["Renato", "35", "35", "35"], badStreak: 2 });
      const onAbuseClosed = jest.fn().mockRejectedValue(new Error("boom"));

      const result = await service.processMessage("5511999999999", "35", {
        onAbuseClosed,
      });

      expect(result.content).toBe(ABUSE_FAREWELL_MESSAGE);
      expect(result.conversation.status).toBe(Status.abuse);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining("conversationId=1"),
      );
    });

    it("does not log the listener error, which could carry message content", async () => {
      setup({
        leadMessages: [
          "Renato",
          "Ainda estou pensando",
          "Ainda estou pensando",
        ],
        badStreak: 2,
      });
      const onAbuseClosed = jest
        .fn()
        .mockRejectedValue(new Error("Ainda estou pensando"));

      await service.processMessage("5511999999999", "Ainda estou pensando", {
        onAbuseClosed,
      });

      const logged = JSON.stringify([
        ...warnSpy.mock.calls,
        ...errorSpy.mock.calls,
      ]);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(logged).not.toContain("Ainda estou pensando");
    });

    it("keeps the closure when the listener throws synchronously", async () => {
      setup({ leadMessages: ["Renato", "35", "35", "35"], badStreak: 2 });
      const onAbuseClosed = jest.fn(() => {
        throw new Error("boom");
      });

      const result = await service.processMessage("5511999999999", "35", {
        onAbuseClosed,
      });

      expect(result.conversation.status).toBe(Status.abuse);
    });

    // O destino do log falhando depois da transação confirmada (zona vermelha,
    // requisito 3): a conversa já está `abuse` no banco, então a resposta
    // precisa ser a despedida, não um 500.
    it("mantém o encerramento e avisa o ouvinte quando o console.warn falha", async () => {
      setup({ leadMessages: ["Renato", "35", "35", "35"], badStreak: 2 });
      warnSpy.mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });
      const onAbuseClosed = jest.fn();

      const result = await service.processMessage("5511999999999", "35", {
        onAbuseClosed,
      });

      expect(result.content).toBe(ABUSE_FAREWELL_MESSAGE);
      expect(result.conversation.status).toBe(Status.abuse);
      expect(onAbuseClosed).toHaveBeenCalledTimes(1);
    });

    it("registra só o id da conversa quando o console.warn falha", async () => {
      setup({
        leadMessages: [
          "Renato",
          "Ainda estou pensando",
          "Ainda estou pensando",
        ],
        badStreak: 2,
      });
      warnSpy.mockImplementation(() => {
        throw new Error("Ainda estou pensando");
      });

      await service.processMessage("5511999999999", "Ainda estou pensando");

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        "Falha ao registrar o encerramento por abuso conversationId=1",
      );
    });

    it("mantém o encerramento quando o ouvinte e o console.error falham", async () => {
      setup({ leadMessages: ["Renato", "35", "35", "35"], badStreak: 2 });
      errorSpy.mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });
      const onAbuseClosed = jest.fn().mockRejectedValue(new Error("boom"));

      const result = await service.processMessage("5511999999999", "35", {
        onAbuseClosed,
      });

      expect(result.conversation.status).toBe(Status.abuse);
    });

    // Cenários do README (Regra 1): visitante legítimo nunca termina em abuse.
    it.each([
      [
        "strong reason",
        [
          ["Oi", FunnelStep.collect_name, FunnelStep.collect_name],
          [
            "Meu nome é Maria Silva",
            FunnelStep.collect_name,
            FunnelStep.collect_age,
          ],
          [
            "Tenho 35 anos",
            FunnelStep.collect_age,
            FunnelStep.collect_purchase_reason,
          ],
          [
            "Quero sair do aluguel e ter minha casa própria",
            FunnelStep.collect_purchase_reason,
            FunnelStep.qualified,
          ],
        ],
      ],
      [
        "vague reason",
        [
          ["Oi", FunnelStep.collect_name, FunnelStep.collect_name],
          [
            "Meu nome é Maria Silva",
            FunnelStep.collect_name,
            FunnelStep.collect_age,
          ],
          [
            "Tenho 35 anos",
            FunnelStep.collect_age,
            FunnelStep.collect_purchase_reason,
          ],
          [
            "Só estou pesquisando preços",
            FunnelStep.collect_purchase_reason,
            FunnelStep.rejected,
          ],
        ],
      ],
      [
        "birth date instead of age",
        [
          ["Oi", FunnelStep.collect_name, FunnelStep.collect_name],
          [
            "Meu nome é Maria Silva",
            FunnelStep.collect_name,
            FunnelStep.collect_age,
          ],
          [
            "Nasci em 15/03/1990",
            FunnelStep.collect_age,
            FunnelStep.collect_purchase_reason,
          ],
          [
            "Quero sair do aluguel e ter minha casa própria",
            FunnelStep.collect_purchase_reason,
            FunnelStep.qualified,
          ],
        ],
      ],
      [
        "question about the age",
        [
          ["Oi", FunnelStep.collect_name, FunnelStep.collect_name],
          [
            "Meu nome é Maria Silva",
            FunnelStep.collect_name,
            FunnelStep.collect_age,
          ],
          [
            "Por que precisa da minha idade?",
            FunnelStep.collect_age,
            FunnelStep.collect_age,
          ],
          [
            "Tenho 35 anos",
            FunnelStep.collect_age,
            FunnelStep.collect_purchase_reason,
          ],
          [
            "Quero sair do aluguel e ter minha casa própria",
            FunnelStep.collect_purchase_reason,
            FunnelStep.qualified,
          ],
        ],
      ],
    ] as Array<[string, Array<[string, FunnelStep, FunnelStep]>]>)(
      "does not close the README scenario: %s",
      async (_name, turns) => {
        const sent: string[] = [];
        let streak = 0;
        for (const [content, from, to] of turns) {
          sent.push(content);
          setup({
            leadMessages: [...sent],
            badStreak: streak,
            funnelStep: from,
            agentFunnelStep: to,
          });

          await service.processMessage("5511999999999", content);

          expect(lastUpdate()).toEqual(
            expect.objectContaining({ badStreak: 0 }),
          );
          streak = 0;
        }
        expect(conversationService.closeForAbuse).not.toHaveBeenCalled();
      },
    );
  });

  describe("turnos sem avanço (F07)", () => {
    const originalTurnsLimit = process.env.ABUSE_NO_PROGRESS_TURNS;
    const originalBadStreak = process.env.ABUSE_BAD_STREAK;
    let warnSpy: jest.SpyInstance;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
      delete process.env.ABUSE_NO_PROGRESS_TURNS;
      delete process.env.ABUSE_BAD_STREAK;
      warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      errorSpy = jest
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
      for (const [name, value] of [
        ["ABUSE_NO_PROGRESS_TURNS", originalTurnsLimit],
        ["ABUSE_BAD_STREAK", originalBadStreak],
      ] as const) {
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      }
    });

    // O último item de `leadMessages` é a mensagem do turno.
    const setup = (options: {
      leadMessages: string[];
      noProgressTurns: number;
      badStreak?: number;
      funnelStep?: FunnelStep;
      agent?: Record<string, unknown>;
    }) => {
      const funnelStep = options.funnelStep ?? FunnelStep.collect_name;
      const conversation = {
        ...mockConversation,
        funnelStep,
        badStreak: options.badStreak ?? 0,
        noProgressTurns: options.noProgressTurns,
      };
      const history = options.leadMessages.flatMap((content, i) => [
        { id: `u${i}`, role: "user", content },
        ...(i < options.leadMessages.length - 1
          ? [{ id: `a${i}`, role: "assistant", content: "ok" }]
          : []),
      ]);

      jest
        .spyOn(conversationService, "findOrCreateConversation")
        .mockResolvedValue(conversation);
      jest.spyOn(conversationService, "createMessage").mockResolvedValue({
        id: `u${options.leadMessages.length - 1}`,
      } as any);
      jest
        .spyOn(conversationService, "getMessages")
        .mockResolvedValue(history as any);
      jest.spyOn(conversationService, "closeForAbuse").mockResolvedValue(true);
      jest
        .spyOn(conversationService, "updateConversation")
        .mockResolvedValue(conversation);
      jest.spyOn(langGraphAgent, "processMessage").mockResolvedValue({
        phoneNumber: "5511999999999",
        messages: [],
        name: null,
        age: null,
        purchaseReason: null,
        qualified: null,
        funnelStep,
        response: "Resposta do agente.",
        closureRule: null,
        pineconeFailed: false,
        ...options.agent,
      } as any);
    };

    const lastUpdate = () =>
      (conversationService.updateConversation as jest.Mock).mock.calls.at(
        -1,
      )[1];

    it("passa ao agente o contador e o limite de turnos sem avanço", async () => {
      setup({ leadMessages: ["oi"], noProgressTurns: 3 });

      await service.processMessage("5511999999999", "oi");

      expect(langGraphAgent.processMessage).toHaveBeenCalledWith(
        "5511999999999",
        [{ role: "user", content: "oi" }],
        expect.objectContaining({ noProgressTurns: 3, noProgressLimit: 6 }),
      );
    });

    it("lê ABUSE_NO_PROGRESS_TURNS a cada mensagem", async () => {
      setup({ leadMessages: ["oi"], noProgressTurns: 0 });
      process.env.ABUSE_NO_PROGRESS_TURNS = " 8 ";

      await service.processMessage("5511999999999", "oi");

      expect(langGraphAgent.processMessage).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ noProgressLimit: 8 }),
      );
    });

    it.each([
      ["soma 1 sem avanço", {}, { increment: 1 }],
      ["zera com avanço de etapa", { funnelStep: FunnelStep.collect_age }, 0],
    ])("%s", async (_name, agent, expected) => {
      setup({ leadMessages: ["oi"], noProgressTurns: 4, agent });

      await service.processMessage("5511999999999", "oi");

      expect(lastUpdate().noProgressTurns).toEqual(expected);
      expect(conversationService.closeForAbuse).not.toHaveBeenCalled();
    });

    it("não grava o contador quando o Pinecone falha", async () => {
      setup({
        leadMessages: ["oi"],
        noProgressTurns: 5,
        funnelStep: FunnelStep.collect_purchase_reason,
        agent: { pineconeFailed: true, qualified: null },
      });

      await service.processMessage("5511999999999", "oi");

      expect(lastUpdate()).not.toHaveProperty("noProgressTurns");
      expect(lastUpdate()).toHaveProperty("badStreak");
    });

    it("conta como turno sem avanço qualquer que seja a mensagem", async () => {
      // Repetição abaixo do limite da sequência soma nos dois contadores.
      setup({
        leadMessages: ["oi", "oi"],
        noProgressTurns: 1,
        badStreak: 0,
      });

      await service.processMessage("5511999999999", "oi");

      expect(lastUpdate()).toEqual(
        expect.objectContaining({
          badStreak: { increment: 1 },
          noProgressTurns: { increment: 1 },
        }),
      );
    });

    it("encerra por no_progress com o limite, a sequência do turno e sem os dados extraídos", async () => {
      setup({
        leadMessages: ["Renato", "Me chamo Carlos", "Me chamo Carlos"],
        noProgressTurns: 5,
        badStreak: 0,
        funnelStep: FunnelStep.collect_age,
        agent: {
          name: "Carlos",
          funnelStep: FunnelStep.collect_age,
          closureRule: "no_progress",
          response: undefined,
        },
      });
      const onAbuseClosed = jest.fn();

      const result = await service.processMessage(
        "5511999999999",
        "Me chamo Carlos",
        { onAbuseClosed },
      );

      expect(conversationService.closeForAbuse).toHaveBeenCalledTimes(1);
      expect(conversationService.closeForAbuse).toHaveBeenCalledWith(
        "1",
        1,
        expect.any(Date),
        ABUSE_FAREWELL_MESSAGE,
        6,
      );
      expect(conversationService.updateConversation).not.toHaveBeenCalled();
      expect(result).toEqual({
        type: "text",
        content: ABUSE_FAREWELL_MESSAGE,
        conversation: {
          phoneNumber: "5511999999999",
          status: Status.abuse,
          funnelStep: FunnelStep.collect_age,
          variables: {
            name: undefined,
            age: undefined,
            purchaseReason: undefined,
          },
        },
      });
      expect(onAbuseClosed).toHaveBeenCalledTimes(1);
      expect(onAbuseClosed).toHaveBeenCalledWith({
        conversationId: "1",
        finishedAt: expect.any(Date),
        funnelStep: FunnelStep.collect_age,
        rule: "no_progress",
        streak: 1,
        turns: 6,
      });
    });

    it("grava a sequência 0 quando a mensagem do turno é válida", async () => {
      setup({
        leadMessages: ["oi"],
        noProgressTurns: 5,
        badStreak: 2,
        agent: { closureRule: "no_progress" },
      });

      await service.processMessage("5511999999999", "oi");

      expect(conversationService.closeForAbuse).toHaveBeenCalledWith(
        "1",
        0,
        expect.any(Date),
        ABUSE_FAREWELL_MESSAGE,
        6,
      );
    });

    it("grava o limite configurado, não 6, no encerramento", async () => {
      process.env.ABUSE_NO_PROGRESS_TURNS = "8";
      setup({
        leadMessages: ["oi"],
        noProgressTurns: 7,
        agent: { closureRule: "no_progress" },
      });

      await service.processMessage("5511999999999", "oi");

      expect(conversationService.closeForAbuse).toHaveBeenCalledWith(
        "1",
        0,
        expect.any(Date),
        ABUSE_FAREWELL_MESSAGE,
        8,
      );
    });

    it("escreve o log com turns, sem streak e sem o conteúdo", async () => {
      setup({
        leadMessages: ["conteúdo secreto"],
        noProgressTurns: 5,
        agent: { closureRule: "no_progress" },
      });

      await service.processMessage("5511999999999", "conteúdo secreto");

      expect(warnSpy.mock.calls).toEqual([
        [
          "Conversa encerrada por abuso conversationId=1 funnelStep=collect_name rule=no_progress turns=6",
        ],
      ]);
    });

    it("a precedência da F02 não muda o contador e não chama o agente", async () => {
      setup({
        leadMessages: ["oi", "tudo bem?", "ok", "😀", "👍👍👍", "(*&%"],
        noProgressTurns: 5,
        badStreak: 2,
      });
      const onAbuseClosed = jest.fn();

      await service.processMessage("5511999999999", "(*&%", { onAbuseClosed });

      expect(langGraphAgent.processMessage).not.toHaveBeenCalled();
      expect(conversationService.closeForAbuse).toHaveBeenCalledWith(
        "1",
        3,
        expect.any(Date),
        ABUSE_FAREWELL_MESSAGE,
      );
      expect(
        (conversationService.closeForAbuse as jest.Mock).mock.calls[0],
      ).toHaveLength(4);
      expect(onAbuseClosed.mock.calls[0][0]).not.toHaveProperty("turns");
      expect(warnSpy.mock.calls[0][0]).toContain("rule=no_text streak=3");
      expect(warnSpy.mock.calls[0][0]).not.toContain("turns=");
    });

    it("falha do banco no encerramento responde erro, sem gravar o contador", async () => {
      setup({
        leadMessages: ["oi"],
        noProgressTurns: 5,
        agent: { closureRule: "no_progress" },
      });
      (conversationService.closeForAbuse as jest.Mock).mockRejectedValue(
        new Error("falha do banco"),
      );

      await expect(
        service.processMessage("5511999999999", "oi"),
      ).rejects.toThrow("falha do banco");

      expect(conversationService.updateConversation).not.toHaveBeenCalled();
      expect(langGraphAgent.processMessage).toHaveBeenCalledTimes(1);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("falha do provedor não grava o contador", async () => {
      setup({ leadMessages: ["oi"], noProgressTurns: 5 });
      (langGraphAgent.processMessage as jest.Mock).mockRejectedValue(
        Object.assign(new Error("Rate limit"), { status: 429 }),
      );

      await expect(
        service.processMessage("5511999999999", "oi"),
      ).rejects.toMatchObject({ status: 429 });

      expect(conversationService.updateConversation).not.toHaveBeenCalled();
      expect(conversationService.closeForAbuse).not.toHaveBeenCalled();
    });

    it("responde 409 sem log nem evento quando outra requisição já encerrou", async () => {
      setup({
        leadMessages: ["oi"],
        noProgressTurns: 5,
        agent: { closureRule: "no_progress" },
      });
      (conversationService.closeForAbuse as jest.Mock).mockResolvedValue(false);
      const onAbuseClosed = jest.fn();

      await expect(
        service.processMessage("5511999999999", "oi", { onAbuseClosed }),
      ).rejects.toMatchObject({ status: HttpStatus.CONFLICT });

      expect(warnSpy).not.toHaveBeenCalled();
      expect(onAbuseClosed).not.toHaveBeenCalled();
    });

    it("mantém o encerramento quando o destino do log falha", async () => {
      setup({
        leadMessages: ["oi"],
        noProgressTurns: 5,
        agent: { closureRule: "no_progress" },
      });
      warnSpy.mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });

      const result = await service.processMessage("5511999999999", "oi");

      expect(result.conversation.status).toBe(Status.abuse);
      expect(errorSpy).toHaveBeenCalledWith(
        "Falha ao registrar o encerramento por abuso conversationId=1",
      );
    });
  });
});
