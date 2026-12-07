import { Test, TestingModule } from "@nestjs/testing";
import { ConversationsController } from "./conversations.controller";
import { ConversationsService } from "./conversations.service";
import {
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { Status, FunnelStep } from "@prisma/client";
import { MessageProtectionGuard } from "./message-protection.guard";
import { HTTP_CODE_METADATA } from "@nestjs/common/constants";
import { ABUSE_FAREWELL_MESSAGE } from "./abuse-closure";

describe("ConversationsController", () => {
  let controller: ConversationsController;
  let service: ConversationsService;
  // O controller registra toda falha do turno com console.error: silenciado em todos os testes, para a saída do
  // npm test não misturar essas linhas com as do próprio jest.
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ConversationsController],
      providers: [
        {
          provide: ConversationsService,
          useValue: {
            processMessage: jest.fn(),
            getStatus: jest.fn(),
          },
        },
      ],
    })
      .overrideGuard(MessageProtectionGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ConversationsController>(ConversationsController);
    service = module.get<ConversationsService>(ConversationsService);
  });

  it("should be defined", () => {
    expect(controller).toBeDefined();
  });

  it("should create message", async () => {
    const mockResponse = {
      type: "text",
      content: "Hello",
      conversation: {
        phoneNumber: "5511999999999",
        status: Status.active,
        funnelStep: FunnelStep.collect_name,
        variables: {
          name: undefined,
          age: undefined,
          purchaseReason: undefined,
        },
      },
    };

    jest.spyOn(service, "processMessage").mockResolvedValue(mockResponse);

    const result = await controller.createMessage("5511999999999", {
      content: "Hello",
    });

    expect(result).toEqual(mockResponse);
    expect(service.processMessage).toHaveBeenCalledWith(
      "5511999999999",
      "Hello",
    );
  });

  it("answers 200 on the messages route", () => {
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        ConversationsController.prototype.createMessage,
      ),
    ).toBe(HttpStatus.OK);
  });

  it("passes the abuse closure response through", async () => {
    const closure = {
      type: "text",
      content: ABUSE_FAREWELL_MESSAGE,
      conversation: {
        phoneNumber: "5511999999999",
        status: Status.abuse,
        funnelStep: FunnelStep.collect_purchase_reason,
        variables: { name: "Renato", age: 35, purchaseReason: undefined },
      },
    };
    jest.spyOn(service, "processMessage").mockResolvedValue(closure);

    const result = await controller.createMessage("5511999999999", {
      content: "35",
    });

    expect(result).toBe(closure);
  });

  it("should throw error when processing message fails", async () => {
    jest
      .spyOn(service, "processMessage")
      .mockRejectedValue(new Error("Test error"));

    await expect(
      controller.createMessage("5511999999999", { content: "Hello" }),
    ).rejects.toThrow(HttpException);
  });

  it("should get status", async () => {
    const mockStatus = {
      phoneNumber: "5511999999999",
      status: Status.active,
      funnelStep: FunnelStep.collect_name,
      variables: {
        name: undefined,
        age: undefined,
        purchaseReason: undefined,
      },
    };

    jest.spyOn(service, "getStatus").mockResolvedValue(mockStatus);

    const result = await controller.getStatus("5511999999999");

    expect(result).toEqual(mockStatus);
    expect(service.getStatus).toHaveBeenCalledWith("5511999999999");
  });

  it("should throw 404 when conversation not found", async () => {
    jest.spyOn(service, "getStatus").mockResolvedValue(null);

    await expect(controller.getStatus("5511999999999")).rejects.toThrow(
      new HttpException("Conversation not found", HttpStatus.NOT_FOUND),
    );
  });

  it("should map provider quota errors to 429", async () => {
    jest
      .spyOn(service, "processMessage")
      .mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));

    await expect(
      controller.createMessage("5511999999999", { content: "Oi" }),
    ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
  });

  it.each([
    [new ConflictException("encerrada"), HttpStatus.CONFLICT],
    [new GoneException("expirou"), HttpStatus.GONE],
  ])(
    "should pass conversation state errors through (%s)",
    async (error, expected) => {
      jest.spyOn(service, "processMessage").mockRejectedValue(error);

      await expect(
        controller.createMessage("5511999999999", { content: "Oi" }),
      ).rejects.toMatchObject({ status: expected });
    },
  );

  it("should map provider auth errors to 503", async () => {
    jest
      .spyOn(service, "processMessage")
      .mockRejectedValue(Object.assign(new Error("bad key"), { status: 401 }));

    await expect(
      controller.createMessage("5511999999999", { content: "Oi" }),
    ).rejects.toMatchObject({ status: HttpStatus.SERVICE_UNAVAILABLE });
  });

  describe("falha no turno", () => {
    // Mesmo formato do erro que o AsyncCaller do LangChain entrega quando o provedor responde insufficient_quota.
    const quotaError = () =>
      Object.assign(
        new Error(
          "429 You exceeded your current quota, please check your plan and billing details.",
        ),
        { name: "InsufficientQuotaError" },
      );
    // Mensagem de um erro qualquer, com texto que não pode chegar ao cliente nem ao log.
    const leakyError = () =>
      Object.assign(
        new Error("falha interna com sk-sintetica-123 e Meu nome é Joana"),
        { code: "P2002" },
      );

    const send = () =>
      controller.createMessage("5511999999999", { content: "Oi" });

    it("responde 503 com o aviso de falta de crédito quando o provedor está sem crédito", async () => {
      jest.spyOn(service, "processMessage").mockRejectedValue(quotaError());

      await expect(send()).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        message:
          "Demonstração temporariamente indisponível: o provedor de IA está sem crédito. Tente novamente mais tarde.",
      });
    });

    it("responde 500 sem devolver a mensagem do erro ao cliente", async () => {
      jest.spyOn(service, "processMessage").mockRejectedValue(leakyError());

      await expect(send()).rejects.toMatchObject({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        message:
          "Não foi possível processar a mensagem agora. Tente novamente.",
      });
    });

    it.each([
      [
        "falta de crédito",
        quotaError,
        "Falha ao processar a mensagem name=InsufficientQuotaError status=- code=- type=- httpStatus=503",
      ],
      [
        "erro não traduzido",
        leakyError,
        "Falha ao processar a mensagem name=Error status=- code=P2002 type=- httpStatus=500",
      ],
    ])(
      "registra uma linha só com os campos seguros (%s)",
      async (_case, makeError, expected) => {
        jest.spyOn(service, "processMessage").mockRejectedValue(makeError());

        await send().catch(() => undefined);

        expect(errorSpy.mock.calls).toEqual([[expected]]);
      },
    );

    it("não registra os erros de estado da conversa (409 e 410)", async () => {
      jest
        .spyOn(service, "processMessage")
        .mockRejectedValueOnce(new ConflictException("encerrada"))
        .mockRejectedValueOnce(new GoneException("expirou"));

      await send().catch(() => undefined);
      await send().catch(() => undefined);

      expect(errorSpy).not.toHaveBeenCalled();
    });

    it("mantém a resposta quando o console.error falha", async () => {
      errorSpy.mockImplementation(() => {
        throw new Error("destino do log indisponível");
      });
      jest.spyOn(service, "processMessage").mockRejectedValue(quotaError());

      await expect(send()).rejects.toMatchObject({
        status: HttpStatus.SERVICE_UNAVAILABLE,
      });
    });
  });
});
