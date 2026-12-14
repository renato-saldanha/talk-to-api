import { execSync } from "child_process";
import { ConflictException } from "@nestjs/common";
import { FunnelStep, PrismaClient, Status } from "@prisma/client";
import { ConversationService } from "../../src/services/conversation.service";
import { SessionService } from "../../src/services/session.service";
import { PrismaService } from "../../src/core/prisma/prisma.service";
import { ConversationsService } from "../../src/conversations/conversations.service";
import { LangGraphAgentService } from "../../src/agents/langgraph-agent.service";
import { ABUSE_FAREWELL_MESSAGE } from "../../src/conversations/abuse-closure";

/**
 * Sequência e encerramento por abuso contra um Postgres real (Regras 3, 5 e 8):
 * a transação do encerramento, a condição `status = active` e o incremento
 * atômico, que nos testes de unidade só passam por um Prisma simulado. Roda
 * quando `TEST_DATABASE_URL` aponta para um banco local (a CI sobe um
 * `postgres:16`); sem a variável, o bloco aparece como pulado, com o motivo.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
// O teste aplica as migrations e grava conversas: uma URL da Neon por engano
// mexeria na produção, então só host local é aceito.
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];
const AGENT_REPLY = "Resposta do agente.";
// Telefones deste processo: a limpeza apaga só o que ele criou.
const PHONE_PREFIX = `5599${process.pid}${Date.now() % 100000}`;

if (
  TEST_DATABASE_URL &&
  !LOCAL_HOSTS.includes(new URL(TEST_DATABASE_URL).hostname)
) {
  throw new Error(
    "TEST_DATABASE_URL precisa apontar para um Postgres local (localhost ou 127.0.0.1).",
  );
}

const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;
const title = "encerramento por abuso com Postgres real";
if (!TEST_DATABASE_URL) {
  // O Jest não mostra o nome nem o console de um arquivo todo pulado: o motivo
  // vai direto para o stderr.
  process.stderr.write(
    `${title}: pulado porque TEST_DATABASE_URL está ausente (veja README §Testes).\n`,
  );
}

// Dublê do agente (fronteira com o LLM): conta as chamadas, avança a etapa nas
// primeiras `advances` chamadas e, com `parties` > 1, segura cada chamada até
// todas as simultâneas chegarem, sem relógio.
class AgentDouble {
  calls = 0;
  private waiting: Array<() => void> = [];

  constructor(
    private advances = 0,
    private parties = 1,
  ) {}

  async processMessage(
    phoneNumber: string,
    messages: Array<{ role: string; content: string }>,
    currentState: { funnelStep: FunnelStep },
  ) {
    this.calls += 1;
    if (this.parties > 1) {
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        if (this.waiting.length === this.parties) {
          this.waiting.forEach((release) => release());
        }
      });
    }
    const steps: FunnelStep[] = [
      FunnelStep.collect_name,
      FunnelStep.collect_age,
      FunnelStep.collect_purchase_reason,
    ];
    const index = steps.indexOf(currentState.funnelStep);
    const funnelStep =
      this.calls <= this.advances && index >= 0 && index < steps.length - 1
        ? steps[index + 1]
        : currentState.funnelStep;
    return {
      ...currentState,
      phoneNumber,
      messages,
      funnelStep,
      response: AGENT_REPLY,
    };
  }
}

// Dublê do agente com a decisão do grafo da F07: sem avanço de etapa e com o
// contador + 1 no limite, devolve `closureRule` e, como o grafo, nenhuma
// resposta. Devolve também o nome que a análise teria extraído, para provar que
// o encerramento não o grava. Com `parties` > 1, segura cada chamada até todas
// as simultâneas chegarem, sem relógio.
class NoProgressAgentDouble {
  calls = 0;
  private waiting: Array<() => void> = [];

  constructor(private parties = 1) {}

  async processMessage(
    phoneNumber: string,
    messages: Array<{ role: string; content: string }>,
    currentState: {
      funnelStep: FunnelStep;
      noProgressTurns?: number;
      noProgressLimit?: number;
    },
  ) {
    this.calls += 1;
    if (this.parties > 1) {
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
        if (this.waiting.length === this.parties) {
          this.waiting.forEach((release) => release());
        }
      });
    }
    const closes =
      (currentState.noProgressTurns ?? 0) + 1 >=
      (currentState.noProgressLimit ?? Number.MAX_SAFE_INTEGER);
    return {
      ...currentState,
      phoneNumber,
      messages,
      name: "Carlos",
      closureRule: closes ? "no_progress" : null,
      pineconeFailed: false,
      response: closes ? undefined : AGENT_REPLY,
    };
  }
}

describeWithDatabase(title, () => {
  let prisma: PrismaClient;
  let conversationService: ConversationService;
  let warnSpy: jest.SpyInstance;
  let phoneCounter = 0;
  const originalLimit = process.env.ABUSE_BAD_STREAK;

  const nextPhone = () => `${PHONE_PREFIX}${++phoneCounter}`;

  const serviceWith = (agent: AgentDouble) =>
    new ConversationsService(
      conversationService,
      agent as unknown as LangGraphAgentService,
    );

  // Conversa na etapa do motivo com a sequência em `badStreak` e um "35" do
  // lead no histórico, para que o próximo "35" seja repetição.
  async function seedConversation(badStreak: number, noProgressTurns = 0) {
    const phoneNumber = nextPhone();
    const conversation = await prisma.conversation.create({
      data: {
        phoneNumber,
        status: Status.active,
        funnelStep: FunnelStep.collect_purchase_reason,
        name: "Maria",
        age: 35,
        badStreak,
        noProgressTurns,
        lastActivity: new Date(),
      },
    });
    await prisma.message.create({
      data: { conversationId: conversation.id, role: "user", content: "35" },
    });
    return conversation;
  }

  const farewellCount = (conversationId: string) =>
    prisma.message.count({
      where: {
        conversationId,
        role: "assistant",
        content: ABUSE_FAREWELL_MESSAGE,
      },
    });

  beforeAll(() => {
    execSync("npx prisma migrate deploy", {
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: "pipe",
    });
    prisma = new PrismaClient({
      datasources: { db: { url: TEST_DATABASE_URL } },
    });
    conversationService = new ConversationService(
      prisma as PrismaService,
      new SessionService(),
    );
  }, 120000);

  beforeEach(() => {
    delete process.env.ABUSE_BAD_STREAK;
    delete process.env.ABUSE_NO_PROGRESS_TURNS;
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    if (originalLimit === undefined) {
      delete process.env.ABUSE_BAD_STREAK;
    } else {
      process.env.ABUSE_BAD_STREAK = originalLimit;
    }
  });

  afterAll(async () => {
    if (!prisma) return;
    const created = { phoneNumber: { startsWith: PHONE_PREFIX } };
    await prisma.message.deleteMany({ where: { conversation: created } });
    await prisma.conversation.deleteMany({ where: created });
    await prisma.$disconnect();
  });

  it("encerra o caso registrado na 5ª mensagem sem chamar o agente e grava o encerramento", async () => {
    const phoneNumber = nextPhone();
    const agent = new AgentDouble(2);
    const service = serviceWith(agent);

    for (const content of ["Maria", "35", "35", "35"]) {
      await service.processMessage(phoneNumber, content);
    }
    const callsBefore = agent.calls;
    const result = await service.processMessage(phoneNumber, "35");

    const stored = await prisma.conversation.findUnique({
      where: { phoneNumber },
    });
    expect({
      content: result.content,
      agentCallsOnClosure: agent.calls - callsBefore,
      status: stored.status,
      badStreak: stored.badStreak,
      funnelStep: stored.funnelStep,
      finishedAtEqualsLastActivity:
        stored.finishedAt?.getTime() === stored.lastActivity.getTime(),
      farewells: await farewellCount(stored.id),
    }).toEqual({
      content: ABUSE_FAREWELL_MESSAGE,
      agentCallsOnClosure: 0,
      status: Status.abuse,
      badStreak: 3,
      funnelStep: FunnelStep.collect_purchase_reason,
      finishedAtEqualsLastActivity: true,
      farewells: 1,
    });
  });

  it("recusa com 409 a mensagem de uma conversa abuse, sem gravá-la e sem expirar", async () => {
    const conversation = await seedConversation(2);
    const agent = new AgentDouble();
    const service = serviceWith(agent);
    await service.processMessage(conversation.phoneNumber, "35");
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastActivity: new Date(Date.now() - 60 * 60 * 1000) },
    });
    const messagesBefore = await prisma.message.count({
      where: { conversationId: conversation.id },
    });

    await expect(
      service.processMessage(conversation.phoneNumber, "Oi"),
    ).rejects.toBeInstanceOf(ConflictException);

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect({
      status: stored.status,
      messages: await prisma.message.count({
        where: { conversationId: conversation.id },
      }),
      agentCalls: agent.calls,
    }).toEqual({
      status: Status.abuse,
      messages: messagesBefore,
      agentCalls: 0,
    });
  });

  it("soma no banco duas mensagens ruins simultâneas abaixo do limite", async () => {
    const conversation = await seedConversation(0);
    const service = serviceWith(new AgentDouble(0, 2));

    await Promise.all([
      service.processMessage(conversation.phoneNumber, "35"),
      service.processMessage(conversation.phoneNumber, "35"),
    ]);

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect({ status: stored.status, badStreak: stored.badStreak }).toEqual({
      status: Status.active,
      badStreak: 2,
    });
  });

  it("não perde incremento com dez escritas simultâneas", async () => {
    const conversation = await seedConversation(0);

    await Promise.all(
      Array.from({ length: 10 }, () =>
        conversationService.updateConversation(conversation.phoneNumber, {
          badStreak: { increment: 1 },
        }),
      ),
    );

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect(stored.badStreak).toBe(10);
  });

  it("encerra uma vez só quando duas mensagens simultâneas completam a sequência", async () => {
    const conversation = await seedConversation(2);
    const service = serviceWith(new AgentDouble());

    const outcomes = await Promise.allSettled([
      service.processMessage(conversation.phoneNumber, "35"),
      service.processMessage(conversation.phoneNumber, "35"),
    ]);

    const summary = outcomes
      .map((o) =>
        o.status === "fulfilled"
          ? o.value.conversation.status
          : o.reason instanceof ConflictException
            ? "409"
            : String(o.reason),
      )
      .sort();
    expect({
      summary,
      farewells: await farewellCount(conversation.id),
      warnings: warnSpy.mock.calls.length,
    }).toEqual({ summary: ["409", Status.abuse], farewells: 1, warnings: 1 });
  });

  it("closeForAbuse simultâneo grava uma despedida e devolve false para o perdedor", async () => {
    const conversation = await seedConversation(2);
    const finishedAt = new Date();

    const results = await Promise.all([
      conversationService.closeForAbuse(
        conversation.id,
        3,
        finishedAt,
        ABUSE_FAREWELL_MESSAGE,
      ),
      conversationService.closeForAbuse(
        conversation.id,
        3,
        finishedAt,
        ABUSE_FAREWELL_MESSAGE,
      ),
    ]);

    expect({
      results: [...results].sort(),
      farewells: await farewellCount(conversation.id),
    }).toEqual({ results: [false, true], farewells: 1 });
  });

  it("encerra por no_progress, grava o limite na transação e não grava o nome extraído", async () => {
    const conversation = await seedConversation(0, 5);
    const service = new ConversationsService(
      conversationService,
      new NoProgressAgentDouble() as unknown as LangGraphAgentService,
    );

    const result = await service.processMessage(conversation.phoneNumber, "oi");

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect({
      content: result.content,
      status: stored.status,
      noProgressTurns: stored.noProgressTurns,
      badStreak: stored.badStreak,
      name: stored.name,
      finishedAtEqualsLastActivity:
        stored.finishedAt?.getTime() === stored.lastActivity.getTime(),
      farewells: await farewellCount(stored.id),
    }).toEqual({
      content: ABUSE_FAREWELL_MESSAGE,
      status: Status.abuse,
      noProgressTurns: 6,
      badStreak: 0,
      name: "Maria",
      finishedAtEqualsLastActivity: true,
      farewells: 1,
    });
  });

  it("soma no banco dois turnos sem avanço simultâneos", async () => {
    const conversation = await seedConversation(0, 1);
    const service = new ConversationsService(
      conversationService,
      new NoProgressAgentDouble(2) as unknown as LangGraphAgentService,
    );

    await Promise.all([
      service.processMessage(conversation.phoneNumber, "oi"),
      service.processMessage(conversation.phoneNumber, "tudo bem?"),
    ]);

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect({
      status: stored.status,
      noProgressTurns: stored.noProgressTurns,
    }).toEqual({ status: Status.active, noProgressTurns: 3 });
  });

  it("encerra uma vez só quando dois turnos simultâneos alcançam o limite", async () => {
    const conversation = await seedConversation(0, 5);
    const service = new ConversationsService(
      conversationService,
      new NoProgressAgentDouble(2) as unknown as LangGraphAgentService,
    );

    const outcomes = await Promise.allSettled([
      service.processMessage(conversation.phoneNumber, "oi"),
      service.processMessage(conversation.phoneNumber, "tudo bem?"),
    ]);

    const summary = outcomes
      .map((o) =>
        o.status === "fulfilled"
          ? o.value.conversation.status
          : o.reason instanceof ConflictException
            ? "409"
            : String(o.reason),
      )
      .sort();
    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect({
      summary,
      noProgressTurns: stored.noProgressTurns,
      farewells: await farewellCount(conversation.id),
      warnings: warnSpy.mock.calls.length,
    }).toEqual({
      summary: ["409", Status.abuse],
      noProgressTurns: 6,
      farewells: 1,
      warnings: 1,
    });
  });

  it("não perde incremento do contador de turnos sem avanço com dez escritas simultâneas", async () => {
    const conversation = await seedConversation(0);

    await Promise.all(
      Array.from({ length: 10 }, () =>
        conversationService.updateConversation(conversation.phoneNumber, {
          noProgressTurns: { increment: 1 },
        }),
      ),
    );

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect(stored.noProgressTurns).toBe(10);
  });

  it("closeForAbuse sem o contador não o altera", async () => {
    const conversation = await seedConversation(2, 5);

    await conversationService.closeForAbuse(
      conversation.id,
      3,
      new Date(),
      ABUSE_FAREWELL_MESSAGE,
    );

    const stored = await prisma.conversation.findUnique({
      where: { id: conversation.id },
    });
    expect({
      status: stored.status,
      badStreak: stored.badStreak,
      noProgressTurns: stored.noProgressTurns,
    }).toEqual({ status: Status.abuse, badStreak: 3, noProgressTurns: 5 });
  });
});
