import { Test, TestingModule } from "@nestjs/testing";
import {
  ConflictException,
  INestApplication,
  ValidationPipe,
} from "@nestjs/common";
import * as request from "supertest";
import { AppModule } from "../src/app.module";
import { HealthService } from "../src/health/health.service";
import {
  ConversationsService,
  MSG_CONVERSATION_FINISHED,
} from "../src/conversations/conversations.service";
import { PrismaService } from "../src/core/prisma/prisma.service";
import { ABUSE_FAREWELL_MESSAGE } from "../src/conversations/abuse-closure";
import { UsageLimitService } from "../src/services/usage-limit.service";
import { buildBlockMessage } from "../src/services/abuse-block";

describe("App (e2e)", () => {
  let app: INestApplication;

  beforeAll(() => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ||
      "postgresql://user:password@localhost:5432/test";
    process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "sk-fake";
    process.env.PINECONE_API_KEY = process.env.PINECONE_API_KEY || "pcsk_fake";
    process.env.PINECONE_INDEX_NAME =
      process.env.PINECONE_INDEX_NAME || "test-index";
    process.env.PINECONE_ENVIRONMENT =
      process.env.PINECONE_ENVIRONMENT || "gcp-starter";
  });

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        $queryRaw: jest.fn().mockResolvedValue([{ "?column?": 1 }]),
        conversation: {
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
        },
        message: { create: jest.fn(), findMany: jest.fn() },
      })
      .overrideProvider(HealthService)
      .useValue({
        checkHealth: jest.fn().mockResolvedValue({
          status: "ok",
          database: "connected",
          pinecone: "connected",
        }),
      })
      .overrideProvider(ConversationsService)
      .useValue({
        processMessage: jest.fn().mockResolvedValue({
          type: "text",
          content: "Hello",
          conversation: {
            phoneNumber: "5511999999999",
            status: "active",
            funnelStep: "collect_name",
            variables: {
              name: undefined,
              age: undefined,
              purchaseReason: undefined,
            },
          },
        }),
        getStatus: jest.fn().mockResolvedValue({
          phoneNumber: "5511999999999",
          status: "active",
          funnelStep: "collect_name",
          variables: {
            name: undefined,
            age: undefined,
            purchaseReason: undefined,
          },
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /health", () => {
    it("returns 200 and health shape", () => {
      return request(app.getHttpServer())
        .get("/health")
        .expect(200)
        .expect((res) => {
          expect(res.body).toHaveProperty("status", "ok");
          expect(res.body).toHaveProperty("database", "connected");
          expect(res.body).toHaveProperty("pinecone", "connected");
        });
    });
  });

  describe("POST /conversations/:phoneNumber/messages", () => {
    it("returns 400 when body is invalid (missing content)", () => {
      return request(app.getHttpServer())
        .post("/conversations/5511999999999/messages")
        .send({})
        .expect(400);
    });

    it("returns 400 when content is not a string", () => {
      return request(app.getHttpServer())
        .post("/conversations/5511999999999/messages")
        .send({ content: 123 })
        .expect(400);
    });

    it("returns 200 and response shape when body is valid", () => {
      return request(app.getHttpServer())
        .post("/conversations/5511999999999/messages")
        .send({ content: "Hello" })
        .expect(200)
        .expect((res) => {
          expect(res.body).toHaveProperty("type", "text");
          expect(res.body).toHaveProperty("content");
          expect(res.body).toHaveProperty("conversation");
          expect(res.body.conversation).toHaveProperty(
            "phoneNumber",
            "5511999999999",
          );
          expect(res.body.conversation).toHaveProperty("status");
          expect(res.body.conversation).toHaveProperty("funnelStep");
          expect(res.body.conversation).toHaveProperty("variables");
        });
    });

    it("returns 200 with the abuse closure response", () => {
      const conversations = app.get(ConversationsService) as any;
      conversations.processMessage.mockResolvedValueOnce({
        type: "text",
        content: ABUSE_FAREWELL_MESSAGE,
        conversation: {
          phoneNumber: "5511999999999",
          status: "abuse",
          funnelStep: "collect_purchase_reason",
          variables: { name: "Renato", age: 35 },
        },
      });

      return request(app.getHttpServer())
        .post("/conversations/5511999999999/messages")
        .send({ content: "35" })
        .expect(200)
        .expect((res) => {
          expect(res.body.content).toBe(ABUSE_FAREWELL_MESSAGE);
          expect(res.body.conversation.status).toBe("abuse");
        });
    });

    it("returns 409 with the message when the conversation is finished", () => {
      const conversations = app.get(ConversationsService) as any;
      conversations.processMessage.mockRejectedValueOnce(
        new ConflictException(MSG_CONVERSATION_FINISHED),
      );

      return request(app.getHttpServer())
        .post("/conversations/5511999999999/messages")
        .send({ content: "Oi de novo" })
        .expect(409)
        .expect((res) => {
          expect(res.body).toHaveProperty("message", MSG_CONVERSATION_FINISHED);
        });
    });
  });

  describe("GET /conversations/:phoneNumber/status", () => {
    it("returns 200 and status shape", () => {
      return request(app.getHttpServer())
        .get("/conversations/5511999999999/status")
        .expect(200)
        .expect((res) => {
          expect(res.body).toHaveProperty("phoneNumber", "5511999999999");
          expect(res.body).toHaveProperty("status");
          expect(res.body).toHaveProperty("funnelStep");
          expect(res.body).toHaveProperty("variables");
        });
    });
  });
});

// F04: bloqueio por IP e resposta do 3º strike, com o guard real e o serviço de
// contadores dublado (a prova contra o PostgreSQL real está em
// test/integration/usage-limit.db.integration.spec.ts).
describe("App (e2e): strikes por IP e bloqueio (F04)", () => {
  let app: INestApplication;
  let usage: {
    hit: jest.Mock;
    purgeOlderThanDays: jest.Mock;
    getBlockStatus: jest.Mock;
    recordStrike: jest.Mock;
  };
  let processMessage: jest.Mock;
  const savedEnv = { ...process.env };

  const body = (status: string) => ({
    type: "text",
    content: status === "abuse" ? ABUSE_FAREWELL_MESSAGE : "Hello",
    conversation: {
      phoneNumber: "5511999999999",
      status,
      funnelStep: "collect_name",
      variables: {},
    },
  });

  beforeEach(async () => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ||
      "postgresql://user:password@localhost:5432/test";
    process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "sk-fake";
    process.env.PINECONE_API_KEY = process.env.PINECONE_API_KEY || "pcsk_fake";
    process.env.PINECONE_INDEX_NAME =
      process.env.PINECONE_INDEX_NAME || "test-index";
    process.env.PINECONE_ENVIRONMENT =
      process.env.PINECONE_ENVIRONMENT || "gcp-starter";
    process.env.DEMO_MODE = "1";
    process.env.CONTACT_EMAIL = "contato@example.com";

    usage = {
      hit: jest.fn().mockResolvedValue(1),
      purgeOlderThanDays: jest.fn().mockResolvedValue(undefined),
      getBlockStatus: jest.fn().mockResolvedValue({ blocked: false }),
      recordStrike: jest.fn().mockResolvedValue({ strikes: 3, blocked: true }),
    };
    processMessage = jest
      .fn()
      .mockImplementation(async (_phone, _content, options) => {
        await options?.onAbuseClosed?.({
          conversationId: "conv-sintetica-e2e",
          finishedAt: new Date("2026-12-09T14:00:00.000Z"),
          funnelStep: "collect_name",
          rule: "repetition",
          streak: 3,
        });
        return body("abuse");
      });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: jest.fn() })
      .overrideProvider(HealthService)
      .useValue({ checkHealth: jest.fn() })
      .overrideProvider(UsageLimitService)
      .useValue(usage)
      .overrideProvider(ConversationsService)
      .useValue({ processMessage })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    process.env = { ...savedEnv };
  });

  it("IP bloqueado recebe 403 com { statusCode, message }, sem contador e sem serviço", async () => {
    usage.getBlockStatus.mockResolvedValue({
      blocked: true,
      blockedAt: new Date(),
      days: 7,
    });

    const res = await request(app.getHttpServer())
      .post("/conversations/5511999999999/messages")
      .set("X-Real-IP", "203.0.113.22")
      .send({ content: "Oi" })
      .expect(403);

    expect(res.body).toEqual({
      statusCode: 403,
      message: buildBlockMessage(),
    });
    expect(res.body.message).toBe(
      "Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏\n\nSe acha que foi um engano, fale comigo em contato@example.com.\n\nObrigada pela compreensão!",
    );
    expect(usage.hit).not.toHaveBeenCalled();
    expect(processMessage).not.toHaveBeenCalled();
  });

  it("o 3º strike devolve a despedida com ipBlocked e blockMessage", async () => {
    const res = await request(app.getHttpServer())
      .post("/conversations/5511999999999/messages")
      .set("X-Real-IP", "203.0.113.21")
      .send({ content: "oi" })
      .expect(200);

    expect(usage.recordStrike).toHaveBeenCalledWith(
      "9ec158a17a98fe09",
      "conv-sintetica-e2e",
      new Date("2026-12-09T14:00:00.000Z"),
    );
    expect(res.body).toEqual({
      ...body("abuse"),
      ipBlocked: true,
      blockMessage: buildBlockMessage(),
    });
  });

  it("encerramento sem bloqueio não leva ipBlocked nem blockMessage", async () => {
    usage.recordStrike.mockResolvedValue({ strikes: 1, blocked: false });

    const res = await request(app.getHttpServer())
      .post("/conversations/5511999999999/messages")
      .set("X-Real-IP", "203.0.113.11")
      .send({ content: "oi" })
      .expect(200);

    expect(res.body).toEqual(body("abuse"));
    expect(res.body).not.toHaveProperty("ipBlocked");
    expect(res.body).not.toHaveProperty("blockMessage");
  });
});
