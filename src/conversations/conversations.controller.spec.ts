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
});
