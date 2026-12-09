import { ConflictException } from "@nestjs/common";
import { Conversation, FunnelStep, Status } from "@prisma/client";
import { ConversationsService } from "./conversations.service";
import { ConversationService } from "../services/conversation.service";
import { LangGraphAgentService } from "../agents/langgraph-agent.service";
import { ABUSE_FAREWELL_MESSAGE } from "./abuse-closure";

/**
 * Teste de classe da sequência e do encerramento por abuso (zona vermelha,
 * Regras 1, 3 e 5): um lote de conversas gerado com semente fixa, com entradas
 * hostis, passa pelo `ConversationsService` real e é comparado a um modelo de
 * referência escrito a partir do PRD §6 F01/F02, sem chamar o classificador nem
 * o código sob teste. Os controles negativos rodam a mesma bateria com a guarda
 * desligada e com o limite deslocado em 1, e precisam reprovar.
 */

const SEED = 20261205;
const CONVERSATIONS = 300;
const PHONE = "5500000000000";
const CONVERSATION_ID = "conv-classe";
const AGENT_REPLY = "Resposta do agente.";

// Gerador determinístico (mulberry32): o mesmo lote em toda execução.
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Mensagens rotuladas à mão pela definição da F01, não pelo classificador:
 * `key` é a forma comparada na repetição (NFC, minúsculas, espaços internos
 * reduzidos a um, sem espaço nem `.,!?…;:` nas pontas) e `null` marca a
 * mensagem sem letras nem números.
 */
const POOL: Array<{ text: string; key: string | null }> = [
  { text: "35", key: "35" },
  { text: "35.", key: "35" },
  { text: " 35 ", key: "35" },
  { text: "35!!!", key: "35" },
  { text: "…35?", key: "35" },
  { text: "3.5", key: "3.5" },
  { text: "OK", key: "ok" },
  { text: "ok", key: "ok" },
  { text: "Ok!", key: "ok" },
  { text: "Maria", key: "maria" },
  { text: "MARIA", key: "maria" },
  { text: "Tenho 35 anos", key: "tenho 35 anos" },
  { text: "tenho  35   anos", key: "tenho 35 anos" },
  { text: "café", key: "café" },
  { text: "café", key: "café" },
  { text: "٣٥", key: "٣٥" },
  { text: "Quero sair do aluguel", key: "quero sair do aluguel" },
  { text: "a".repeat(500), key: "a".repeat(500) },
  { text: "zero​width", key: "zero​width" },
  { text: "😀", key: null },
  { text: "👍👍👍", key: null },
  { text: "(*&%", key: null },
  { text: "...", key: null },
  { text: "?!", key: null },
  { text: "​", key: null },
  { text: "🇧🇷", key: null },
  { text: "—", key: null },
];
const NO_TEXT = POOL.filter((m) => m.key === null);

// Valor de `ABUSE_BAD_STREAK` e o limite que o PRD manda valer para ele:
// inteiro maior ou igual a 1 vale como está; o resto cai no padrão 3.
const LIMITS: Array<{ env: string | undefined; limit: number }> = [
  { env: "1", limit: 1 },
  { env: "2", limit: 2 },
  { env: "3", limit: 3 },
  { env: "4", limit: 4 },
  { env: "5", limit: 5 },
  { env: undefined, limit: 3 },
  { env: "", limit: 3 },
  { env: "2.5", limit: 3 },
  { env: "abc", limit: 3 },
  { env: "0", limit: 3 },
  { env: "-2", limit: 3 },
];

type FinalStep = typeof FunnelStep.qualified | typeof FunnelStep.rejected;

interface Turn {
  message: { text: string; key: string | null };
  // Se o agente for chamado neste turno, a etapa avança.
  advance: boolean;
  finalStep: FinalStep;
}

interface Scenario {
  env: string | undefined;
  limit: number;
  turns: Turn[];
}

interface Trace {
  turns: Array<{ outcome: string; agentCalls: number; warnings: string[] }>;
  final: { status: Status; badStreak: number; funnelStep: FunnelStep };
  farewells: number;
}

function pick<T>(random: () => number, items: T[]): T {
  return items[Math.floor(random() * items.length)];
}

function generateScenarios(): Scenario[] {
  const random = createRandom(SEED);
  const scenarios: Scenario[] = [];
  for (let c = 0; c < CONVERSATIONS; c++) {
    const { env, limit } = pick(random, LIMITS);
    const length = 3 + Math.floor(random() * 14);
    const turns: Turn[] = [];
    let lastKey: string | null = null;
    for (let t = 0; t < length; t++) {
      const roll = random();
      let message: { text: string; key: string | null };
      if (lastKey !== null && roll < 0.45) {
        // Repetição, quase sempre com outra grafia da mesma mensagem.
        message = pick(
          random,
          POOL.filter((m) => m.key === lastKey),
        );
      } else if (roll < 0.65) {
        message = pick(random, NO_TEXT);
      } else {
        message = pick(random, POOL);
      }
      if (message.key !== null) {
        lastKey = message.key;
      }
      turns.push({
        message,
        advance: random() < 0.2,
        finalStep: random() < 0.5 ? FunnelStep.qualified : FunnelStep.rejected,
      });
    }
    scenarios.push({ env, limit, turns });
  }
  return scenarios;
}

function nextStep(step: FunnelStep, finalStep: FinalStep): FunnelStep {
  if (step === FunnelStep.collect_name) return FunnelStep.collect_age;
  if (step === FunnelStep.collect_age)
    return FunnelStep.collect_purchase_reason;
  return finalStep;
}

/**
 * Modelo de referência: o que o PRD manda acontecer, calculado do dado bruto.
 * Também devolve os casos da definição que o cenário exercitou.
 */
function expectedTrace(scenario: Scenario): { trace: Trace; cases: string[] } {
  const cases: string[] = [];
  const turns: Trace["turns"] = [];
  let status: Status = Status.active;
  let step: FunnelStep = FunnelStep.collect_name;
  let streak = 0;
  let farewells = 0;
  let reference: { text: string; key: string } | null = null;
  let previousWasNoText = false;

  for (const turn of scenario.turns) {
    if (status !== Status.active) {
      if (status === Status.abuse) cases.push("409 depois do encerramento");
      turns.push({ outcome: "conflict", agentCalls: 0, warnings: [] });
      continue;
    }
    const { text, key } = turn.message;
    const noText = key === null;
    const repetition = !noText && reference !== null && key === reference.key;
    const bad = noText || repetition;
    if (repetition && text !== reference.text) {
      cases.push("repetição com outra grafia");
    }
    if (repetition && previousWasNoText) {
      cases.push("repetição com mensagem sem texto no meio");
    }
    if (!noText) reference = { text, key };
    previousWasNoText = noText;

    if (bad && streak + 1 >= scenario.limit) {
      streak += 1;
      status = Status.abuse;
      farewells += 1;
      const rule = noText ? "no_text" : "repetition";
      cases.push(`encerra por ${rule}`);
      if (scenario.limit === 1) cases.push("limite 1");
      if (scenario.env === undefined || !/^\d+$/.test(scenario.env)) {
        cases.push("limite inválido cai no padrão");
      }
      turns.push({
        outcome: "abuse",
        agentCalls: 0,
        warnings: [
          `Conversa encerrada por abuso conversationId=${CONVERSATION_ID} funnelStep=${step} rule=${rule} streak=${streak}`,
        ],
      });
      continue;
    }

    const next = turn.advance ? nextStep(step, turn.finalStep) : step;
    const advanced = next !== step;
    if (streak > 0 && !bad) cases.push("mensagem válida zera");
    if (streak > 0 && bad && advanced) cases.push("etapa que avançou zera");
    streak = !bad || advanced ? 0 : streak + 1;
    step = next;
    if (step === FunnelStep.qualified || step === FunnelStep.rejected) {
      status =
        step === FunnelStep.qualified ? Status.qualified : Status.rejected;
      cases.push("funil concluído");
    }
    turns.push({ outcome: "reply", agentCalls: 1, warnings: [] });
  }

  return {
    trace: {
      turns,
      final: { status, badStreak: streak, funnelStep: step },
      farewells,
    },
    cases,
  };
}

// Dublê da persistência (fronteira com o banco), fiel ao contrato de
// `ConversationService`: incremento como soma e encerramento condicionado a
// `status = active`.
class InMemoryConversationStore {
  conversation: Conversation | null = null;
  messages: Array<{ id: string; role: string; content: string }> = [];

  async findOrCreateConversation(phoneNumber: string): Promise<Conversation> {
    if (!this.conversation) {
      this.conversation = {
        id: CONVERSATION_ID,
        phoneNumber,
        status: Status.active,
        funnelStep: FunnelStep.collect_name,
        badStreak: 0,
        noProgressTurns: 0,
        name: null,
        age: null,
        birthDate: null,
        purchaseReason: null,
        qualified: null,
        lastActivity: new Date(0),
        createdAt: new Date(0),
        finishedAt: null,
      };
    }
    return { ...this.conversation };
  }

  async createMessage(_conversationId: string, role: string, content: string) {
    const message = { id: `m${this.messages.length + 1}`, role, content };
    this.messages.push(message);
    return message;
  }

  async getMessages() {
    return this.messages.map((m) => ({ ...m }));
  }

  async updateConversation(
    _phoneNumber: string,
    data: Record<string, unknown>,
  ): Promise<Conversation> {
    for (const [field, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (
        (field === "badStreak" || field === "noProgressTurns") &&
        typeof value === "object"
      ) {
        this.conversation[field] += (value as { increment: number }).increment;
      } else {
        (this.conversation as unknown as Record<string, unknown>)[field] =
          value;
      }
    }
    return { ...this.conversation };
  }

  async closeForAbuse(
    _conversationId: string,
    streak: number,
    finishedAt: Date,
    farewell: string,
  ): Promise<boolean> {
    if (this.conversation.status !== Status.active) return false;
    Object.assign(this.conversation, {
      status: Status.abuse,
      badStreak: streak,
      finishedAt,
      lastActivity: finishedAt,
    });
    this.messages.push({
      id: `m${this.messages.length + 1}`,
      role: "assistant",
      content: farewell,
    });
    return true;
  }
}

// Dublê do agente (fronteira com o LLM): conta as chamadas e avança a etapa
// conforme o roteiro do turno.
class ScriptedAgent {
  calls = 0;
  turn: Turn;

  async processMessage(
    phoneNumber: string,
    messages: Array<{ role: string; content: string }>,
    currentState: { funnelStep: FunnelStep },
  ) {
    this.calls += 1;
    const funnelStep = this.turn.advance
      ? nextStep(currentState.funnelStep, this.turn.finalStep)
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

async function actualTrace(
  scenario: Scenario,
  env: string | undefined,
  warnings: string[],
): Promise<Trace> {
  if (env === undefined) {
    delete process.env.ABUSE_BAD_STREAK;
  } else {
    process.env.ABUSE_BAD_STREAK = env;
  }
  const store = new InMemoryConversationStore();
  const agent = new ScriptedAgent();
  const service = new ConversationsService(
    store as unknown as ConversationService,
    agent as unknown as LangGraphAgentService,
  );

  const turns: Trace["turns"] = [];
  for (const turn of scenario.turns) {
    agent.turn = turn;
    const callsBefore = agent.calls;
    warnings.length = 0;
    let outcome: string;
    try {
      const result = await service.processMessage(PHONE, turn.message.text);
      if (result.conversation.status !== Status.abuse) {
        outcome = result.content === AGENT_REPLY ? "reply" : "reply-errada";
      } else {
        outcome =
          result.content === ABUSE_FAREWELL_MESSAGE ? "abuse" : "abuse-errada";
      }
    } catch (error) {
      outcome =
        error instanceof ConflictException ? "conflict" : `erro: ${error}`;
    }
    turns.push({
      outcome,
      agentCalls: agent.calls - callsBefore,
      warnings: [...warnings],
    });
  }

  const conversation = store.conversation;
  return {
    turns,
    final: {
      status: conversation.status,
      badStreak: conversation.badStreak,
      funnelStep: conversation.funnelStep,
    },
    farewells: store.messages.filter(
      (m) => m.role === "assistant" && m.content === ABUSE_FAREWELL_MESSAGE,
    ).length,
  };
}

describe("sequência e encerramento por abuso: lote gerado com semente fixa", () => {
  const scenarios = generateScenarios();
  const expected = scenarios.map((s) => expectedTrace(s));
  const originalLimit = process.env.ABUSE_BAD_STREAK;
  const warnings: string[] = [];
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest
      .spyOn(console, "warn")
      .mockImplementation((line: string) => warnings.push(line));
  });

  afterEach(() => {
    warnSpy.mockRestore();
    if (originalLimit === undefined) {
      delete process.env.ABUSE_BAD_STREAK;
    } else {
      process.env.ABUSE_BAD_STREAK = originalLimit;
    }
  });

  // Quantos cenários divergem do modelo quando o serviço lê `envFor(cenário)`.
  async function countMismatches(
    envFor: (scenario: Scenario) => string | undefined,
    only: (scenario: Scenario) => boolean = () => true,
  ): Promise<number> {
    let mismatches = 0;
    for (let i = 0; i < scenarios.length; i++) {
      if (!only(scenarios[i])) continue;
      const actual = await actualTrace(
        scenarios[i],
        envFor(scenarios[i]),
        warnings,
      );
      if (JSON.stringify(actual) !== JSON.stringify(expected[i].trace)) {
        mismatches += 1;
      }
    }
    return mismatches;
  }

  it("o lote exercita cada caso da definição", () => {
    const covered = new Set(expected.flatMap((e) => e.cases));

    expect([...covered].sort()).toEqual(
      [
        "409 depois do encerramento",
        "encerra por no_text",
        "encerra por repetition",
        "etapa que avançou zera",
        "funil concluído",
        "limite 1",
        "limite inválido cai no padrão",
        "mensagem válida zera",
        "repetição com mensagem sem texto no meio",
        "repetição com outra grafia",
      ].sort(),
    );
  });

  it("cada conversa do lote segue o modelo de referência", async () => {
    const divergent: number[] = [];
    for (let i = 0; i < scenarios.length; i++) {
      const actual = await actualTrace(
        scenarios[i],
        scenarios[i].env,
        warnings,
      );
      if (JSON.stringify(actual) !== JSON.stringify(expected[i].trace)) {
        divergent.push(i);
      }
    }

    expect(divergent).toEqual([]);
  });

  // Controles negativos: a bateria precisa reprovar uma versão errada.
  it("reprova o serviço com a guarda desligada", async () => {
    const mismatches = await countMismatches(() =>
      String(Number.MAX_SAFE_INTEGER),
    );

    expect(mismatches).toBeGreaterThan(0);
  });

  it("reprova o serviço com o limite deslocado em 1", async () => {
    const mismatches = await countMismatches(
      (s) => String(s.limit + 1),
      (s) => expected[scenarios.indexOf(s)].trace.farewells > 0,
    );

    expect(mismatches).toBeGreaterThan(0);
  });
});
