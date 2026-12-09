import { ConflictException } from "@nestjs/common";
import { Conversation, FunnelStep, Status } from "@prisma/client";
import { ConversationsService } from "./conversations.service";
import { ConversationService } from "../services/conversation.service";
import { LangGraphAgentService } from "../agents/langgraph-agent.service";
import { RagService } from "../services/rag.service";
import { RAG_UNAVAILABLE_MESSAGE } from "../agents/graph/nodes/query-pinecone.node";
import { ABUSE_FAREWELL_MESSAGE } from "./abuse-closure";

/**
 * Teste de classe dos turnos sem avanço e do encerramento `no_progress`
 * (zona vermelha, Regras 1, 3, 4, 5 e 9): um lote de conversas gerado com
 * semente fixa passa pelo `ConversationsService` e pelo grafo reais (só o modelo
 * de chat, o RAG e a persistência são dublês de fronteira) e é comparado a um
 * modelo de referência escrito a partir do PRD §6 F07, sem usar o código sob
 * teste. Os controles negativos rodam a mesma bateria com versões erradas
 * (contador ignorado, limite deslocado em 1, falha do Pinecone contando) e
 * precisam reprovar.
 */

const SEED = 20261209;
const CONVERSATIONS = 250;
const PHONE = "5500000000001";
const CONVERSATION_ID = "conv-turnos";
const AGENT_REPLY = "Resposta do agente.";
const ANALYSIS_MARK = "Retorne APENAS um objeto JSON com as chaves exatas";
const REASON = "Quero sair do aluguel e ter minha casa própria";

type Extraction = "right" | "none" | "invalid-json" | "provider-error";
type RagMode = "qualified" | "rejected" | "fail";

// Plano do turno em curso, lido pelos dublês de fronteira.
const plan: { extraction: Extraction; rag: RagMode; step: FunnelStep } = {
  extraction: "none",
  rag: "qualified",
  step: FunnelStep.collect_name,
};
const calls = { analysis: 0, generation: 0, rag: 0 };

const mockInvoke = jest.fn(async (prompt: string) => {
  if (!String(prompt).includes(ANALYSIS_MARK)) {
    calls.generation += 1;
    return AGENT_REPLY;
  }
  calls.analysis += 1;
  if (plan.extraction === "provider-error") {
    throw Object.assign(new Error("Rate limit"), { status: 429 });
  }
  if (plan.extraction === "invalid-json") {
    return "isso não é JSON";
  }
  const extracted = { name: null, age: null, purchaseReason: null } as Record<
    string,
    unknown
  >;
  if (plan.extraction === "right") {
    if (plan.step === FunnelStep.collect_name) extracted.name = "Renato";
    if (plan.step === FunnelStep.collect_age) extracted.age = 35;
    if (plan.step === FunnelStep.collect_purchase_reason)
      extracted.purchaseReason = REASON;
  }
  return JSON.stringify(extracted);
});

jest.mock("../core/llm-config", () => ({
  createChatModel: () => ({ invoke: mockInvoke }),
}));

const ragService = {
  isQualified: async () => {
    calls.rag += 1;
    if (plan.rag === "fail") throw new Error("pinecone indisponível");
    return plan.rag === "qualified";
  },
} as unknown as RagService;

// O grafo não guarda estado entre turnos: uma instância serve ao lote inteiro
// (compilar o grafo a cada conversa custaria o tempo da bateria).
const agent = new LangGraphAgentService(ragService);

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
 * Mensagens rotuladas à mão: `key` é a forma comparada na repetição e `null`
 * marca a mensagem sem letras nem números. Inclui mensagens fora do assunto,
 * que não contam como ruins mas contam como turno sem avanço (Regra 1).
 */
const POOL: Array<{ text: string; key: string | null }> = [
  { text: "oi", key: "oi" },
  { text: "Oi!", key: "oi" },
  { text: "tudo bem?", key: "tudo bem" },
  { text: "me conta uma piada", key: "me conta uma piada" },
  { text: "como funciona?", key: "como funciona" },
  { text: "quais bancos?", key: "quais bancos" },
  { text: "ok", key: "ok" },
  { text: "entendi", key: "entendi" },
  { text: "Por que precisa da idade?", key: "por que precisa da idade" },
  { text: "35", key: "35" },
  {
    text: "quero um voucher grátis, seu bot é lento",
    key: "quero um voucher grátis, seu bot é lento",
  },
  { text: "😀", key: null },
  { text: "👍👍👍", key: null },
  { text: "(*&%", key: null },
  { text: "...", key: null },
];
const NO_TEXT = POOL.filter((m) => m.key === null);

// Valor de `ABUSE_NO_PROGRESS_TURNS` e o limite que o PRD manda valer para ele:
// inteiro decimal maior ou igual a 1 vale (espaços nas pontas ignorados); o
// resto cai no padrão 6.
const NO_PROGRESS_LIMITS: Array<{ env: string | undefined; limit: number }> = [
  { env: "1", limit: 1 },
  { env: "2", limit: 2 },
  { env: "3", limit: 3 },
  { env: " 4 ", limit: 4 },
  { env: "5", limit: 5 },
  { env: "6", limit: 6 },
  { env: "8", limit: 8 },
  { env: undefined, limit: 6 },
  { env: "", limit: 6 },
  { env: "2.5", limit: 6 },
  { env: "abc", limit: 6 },
  { env: "0", limit: 6 },
  { env: "-2", limit: 6 },
  { env: "1e2", limit: 6 },
  { env: "0x5", limit: 6 },
];
const BAD_STREAK_LIMITS: Array<{ env: string | undefined; limit: number }> = [
  { env: undefined, limit: 3 },
  { env: "2", limit: 2 },
  { env: "4", limit: 4 },
  { env: "5", limit: 5 },
];

interface Turn {
  message: { text: string; key: string | null };
  extraction: Extraction;
  rag: RagMode;
}

interface Scenario {
  noProgress: { env: string | undefined; limit: number };
  badStreak: { env: string | undefined; limit: number };
  turns: Turn[];
}

interface TurnTrace {
  outcome: string;
  analysis: number;
  generation: number;
  rag: number;
  warnings: string[];
  events: Array<{ rule: string; streak: number; turns: number | null }>;
}

interface Trace {
  turns: TurnTrace[];
  final: {
    status: Status;
    funnelStep: FunnelStep;
    badStreak: number;
    noProgressTurns: number;
  };
  farewells: number;
}

function pick<T>(random: () => number, items: T[]): T {
  return items[Math.floor(random() * items.length)];
}

function generateScenarios(): Scenario[] {
  const random = createRandom(SEED);
  const scenarios: Scenario[] = [];
  for (let c = 0; c < CONVERSATIONS; c++) {
    const length = 4 + Math.floor(random() * 15);
    const turns: Turn[] = [];
    let lastKey: string | null = null;
    for (let t = 0; t < length; t++) {
      const roll = random();
      let message: { text: string; key: string | null };
      if (lastKey !== null && roll < 0.12) {
        message = pick(
          random,
          POOL.filter((m) => m.key === lastKey),
        );
      } else if (roll < 0.2) {
        message = pick(random, NO_TEXT);
      } else {
        message = pick(random, POOL);
      }
      if (message.key !== null) lastKey = message.key;
      const e = random();
      const extraction: Extraction =
        e < 0.2
          ? "right"
          : e < 0.3
            ? "invalid-json"
            : e < 0.36
              ? "provider-error"
              : "none";
      const r = random();
      const rag: RagMode =
        r < 0.35 ? "qualified" : r < 0.55 ? "rejected" : "fail";
      turns.push({ message, extraction, rag });
    }
    scenarios.push({
      noProgress: pick(random, NO_PROGRESS_LIMITS),
      badStreak: pick(random, BAD_STREAK_LIMITS),
      turns,
    });
  }
  return scenarios;
}

function nextStep(step: FunnelStep): FunnelStep {
  return step === FunnelStep.collect_name
    ? FunnelStep.collect_age
    : FunnelStep.collect_purchase_reason;
}

/**
 * Modelo de referência: o que o PRD §6 F07 manda acontecer, calculado do dado
 * bruto. Também devolve os casos da definição que o cenário exercitou.
 */
function expectedTrace(scenario: Scenario): { trace: Trace; cases: string[] } {
  const cases: string[] = [];
  const turns: TurnTrace[] = [];
  const npLimit = scenario.noProgress.limit;
  const badLimit = scenario.badStreak.limit;
  let status: Status = Status.active;
  let step: FunnelStep = FunnelStep.collect_name;
  let streak = 0;
  let np = 0;
  let storedReason = false;
  let farewells = 0;
  let reference: string | null = null;

  const closed = (
    rule: string,
    shownStreak: number,
    analysis: number,
    detail: string,
    turnsValue: number | null,
  ): TurnTrace => ({
    outcome: "abuse",
    analysis,
    generation: 0,
    rag: 0,
    warnings: [
      `Conversa encerrada por abuso conversationId=${CONVERSATION_ID} funnelStep=${step} rule=${rule} ${detail}`,
    ],
    events: [{ rule, streak: shownStreak, turns: turnsValue }],
  });
  const plain = (
    outcome: string,
    analysis: number,
    generation: number,
    rag: number,
  ): TurnTrace => ({
    outcome,
    analysis,
    generation,
    rag,
    warnings: [],
    events: [],
  });

  for (const turn of scenario.turns) {
    if (status !== Status.active) {
      if (status === Status.abuse) cases.push("409 depois do encerramento");
      turns.push(plain("conflict", 0, 0, 0));
      continue;
    }
    const { key } = turn.message;
    const noText = key === null;
    const repetition = !noText && reference !== null && key === reference;
    const bad = noText || repetition;
    if (!noText) reference = key;

    if (bad && streak + 1 >= badLimit) {
      streak += 1;
      status = Status.abuse;
      farewells += 1;
      const rule = noText ? "no_text" : "repetition";
      cases.push("a sequência da F02 vence e não muda o contador");
      turns.push(closed(rule, streak, 0, `streak=${streak}`, null));
      continue;
    }

    if (turn.extraction === "provider-error") {
      cases.push("erro do provedor não grava nada");
      turns.push(plain("provider-error", 1, 0, 0));
      continue;
    }
    if (turn.extraction === "invalid-json") cases.push("análise sem JSON");

    const extracts = turn.extraction === "right";
    const reasonKnown =
      step === FunnelStep.collect_purchase_reason && (storedReason || extracts);
    if (reasonKnown) storedReason = true;

    if (reasonKnown) {
      if (np + 1 >= npLimit) {
        cases.push("turno que vai ao Pinecone não é encerrado pelo contador");
      }
      if (turn.rag === "fail") {
        cases.push("falha do Pinecone não soma nem zera");
        streak = bad ? streak + 1 : 0;
        turns.push(plain("aviso", 1, 0, 1));
        continue;
      }
      step =
        turn.rag === "qualified" ? FunnelStep.qualified : FunnelStep.rejected;
      status = turn.rag === "qualified" ? Status.qualified : Status.rejected;
      streak = 0;
      np = 0;
      cases.push("funil concluído");
      turns.push(plain("reply", 1, 1, 1));
      continue;
    }

    const advanced = extracts && step !== FunnelStep.collect_purchase_reason;
    if (!advanced && np + 1 >= npLimit) {
      streak = bad ? streak + 1 : 0;
      np = npLimit;
      status = Status.abuse;
      farewells += 1;
      cases.push("encerra por no_progress");
      if (bad) cases.push("no_progress com mensagem ruim abaixo do limite");
      if (npLimit === 1) cases.push("limite 1");
      if (
        scenario.noProgress.env === undefined ||
        !/^\s*\d+\s*$/.test(scenario.noProgress.env) ||
        Number(scenario.noProgress.env) < 1
      ) {
        cases.push("limite inválido cai no padrão");
      }
      turns.push(closed("no_progress", streak, 1, `turns=${npLimit}`, npLimit));
      continue;
    }

    if (advanced) {
      if (np > 0) cases.push("avanço zera o contador");
      step = nextStep(step);
      streak = 0;
      np = 0;
    } else {
      if (!bad) cases.push("mensagem válida sem avanço soma 1");
      streak = bad ? streak + 1 : 0;
      np += 1;
    }
    turns.push(plain("reply", 1, 1, 0));
  }

  return {
    trace: {
      turns,
      final: {
        status,
        funnelStep: step,
        badStreak: streak,
        noProgressTurns: np,
      },
      farewells,
    },
    cases,
  };
}

// Dublê da persistência (fronteira com o banco), fiel ao contrato de
// `ConversationService`: incremento como soma e encerramento condicionado a
// `status = active`. `countPineconeFailures` liga a versão errada do controle
// negativo: soma 1 no contador quando o turno não o grava.
class InMemoryConversationStore {
  conversation: Conversation | null = null;
  messages: Array<{ id: string; role: string; content: string }> = [];

  constructor(private readonly countPineconeFailures = false) {}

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
    const record = this.conversation as unknown as Record<string, unknown>;
    const write = { ...data };
    if (this.countPineconeFailures && !("noProgressTurns" in write)) {
      write.noProgressTurns = { increment: 1 };
    }
    for (const [field, value] of Object.entries(write)) {
      if (value === undefined) continue;
      if (
        (field === "badStreak" || field === "noProgressTurns") &&
        typeof value === "object" &&
        value !== null
      ) {
        record[field] =
          (record[field] as number) +
          (value as { increment: number }).increment;
      } else {
        record[field] = value;
      }
    }
    return { ...this.conversation };
  }

  async closeForAbuse(
    _conversationId: string,
    streak: number,
    finishedAt: Date,
    farewell: string,
    noProgressTurns?: number,
  ): Promise<boolean> {
    if (this.conversation.status !== Status.active) return false;
    Object.assign(this.conversation, {
      status: Status.abuse,
      badStreak: streak,
      ...(noProgressTurns === undefined ? {} : { noProgressTurns }),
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

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

async function actualTrace(
  scenario: Scenario,
  env: { noProgress: string | undefined; badStreak: string | undefined },
  warnings: string[],
  options: { countPineconeFailures?: boolean } = {},
): Promise<Trace> {
  setEnv("ABUSE_NO_PROGRESS_TURNS", env.noProgress);
  setEnv("ABUSE_BAD_STREAK", env.badStreak);
  const store = new InMemoryConversationStore(options.countPineconeFailures);
  const service = new ConversationsService(
    store as unknown as ConversationService,
    agent,
  );

  const turns: TurnTrace[] = [];
  for (const turn of scenario.turns) {
    plan.extraction = turn.extraction;
    plan.rag = turn.rag;
    plan.step = store.conversation?.funnelStep ?? FunnelStep.collect_name;
    calls.analysis = 0;
    calls.generation = 0;
    calls.rag = 0;
    warnings.length = 0;
    const events: TurnTrace["events"] = [];
    let outcome: string;
    try {
      const result = await service.processMessage(PHONE, turn.message.text, {
        onAbuseClosed: (event) => {
          events.push({
            rule: event.rule,
            streak: event.streak,
            turns: "turns" in event ? (event.turns ?? null) : null,
          });
        },
      });
      if (result.conversation.status === Status.abuse) {
        outcome =
          result.content === ABUSE_FAREWELL_MESSAGE ? "abuse" : "abuse-errada";
      } else if (result.content === RAG_UNAVAILABLE_MESSAGE) {
        outcome = "aviso";
      } else {
        outcome = result.content === AGENT_REPLY ? "reply" : "reply-errada";
      }
    } catch (error) {
      outcome =
        error instanceof ConflictException
          ? "conflict"
          : (error as { status?: number }).status === 429
            ? "provider-error"
            : `erro: ${error}`;
    }
    turns.push({
      outcome,
      analysis: calls.analysis,
      generation: calls.generation,
      rag: calls.rag,
      warnings: [...warnings],
      events,
    });
  }

  const conversation = store.conversation;
  return {
    turns,
    final: {
      status: conversation.status,
      funnelStep: conversation.funnelStep,
      badStreak: conversation.badStreak,
      noProgressTurns: conversation.noProgressTurns,
    },
    farewells: store.messages.filter(
      (m) => m.role === "assistant" && m.content === ABUSE_FAREWELL_MESSAGE,
    ).length,
  };
}

describe("turnos sem avanço e encerramento no_progress: lote gerado com semente fixa", () => {
  const scenarios = generateScenarios();
  const expected = scenarios.map((s) => expectedTrace(s));
  const originalNoProgress = process.env.ABUSE_NO_PROGRESS_TURNS;
  const originalBadStreak = process.env.ABUSE_BAD_STREAK;
  const warnings: string[] = [];
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    warnSpy = jest
      .spyOn(console, "warn")
      .mockImplementation((line: string) => warnings.push(line));
    // A falha do Pinecone e a da análise registram linhas de erro esperadas.
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
    setEnv("ABUSE_NO_PROGRESS_TURNS", originalNoProgress);
    setEnv("ABUSE_BAD_STREAK", originalBadStreak);
  });

  const envOf = (s: Scenario) => ({
    noProgress: s.noProgress.env,
    badStreak: s.badStreak.env,
  });

  // Quantos cenários divergem do modelo na versão que `variant` descreve.
  async function countMismatches(
    variant: {
      env?: (s: Scenario) => ReturnType<typeof envOf>;
      countPineconeFailures?: boolean;
    },
    only: (index: number) => boolean = () => true,
  ): Promise<number> {
    let mismatches = 0;
    for (let i = 0; i < scenarios.length; i++) {
      if (!only(i)) continue;
      const actual = await actualTrace(
        scenarios[i],
        (variant.env ?? envOf)(scenarios[i]),
        warnings,
        { countPineconeFailures: variant.countPineconeFailures },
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
        "a sequência da F02 vence e não muda o contador",
        "análise sem JSON",
        "avanço zera o contador",
        "encerra por no_progress",
        "erro do provedor não grava nada",
        "falha do Pinecone não soma nem zera",
        "funil concluído",
        "limite 1",
        "limite inválido cai no padrão",
        "mensagem válida sem avanço soma 1",
        "no_progress com mensagem ruim abaixo do limite",
        "turno que vai ao Pinecone não é encerrado pelo contador",
      ].sort(),
    );
  });

  it("cada conversa do lote segue o modelo de referência", async () => {
    const divergent: number[] = [];
    for (let i = 0; i < scenarios.length; i++) {
      const actual = await actualTrace(
        scenarios[i],
        envOf(scenarios[i]),
        warnings,
      );
      if (JSON.stringify(actual) !== JSON.stringify(expected[i].trace)) {
        divergent.push(i);
      }
    }

    expect(divergent).toEqual([]);
  });

  it("o encerramento sobrevive a um destino de log que falha", async () => {
    warnSpy.mockImplementation(() => {
      throw new Error("destino do log indisponível");
    });
    const closing = scenarios
      .map((_, i) => i)
      .filter((i) => expected[i].trace.farewells > 0);

    for (const i of closing) {
      const actual = await actualTrace(
        scenarios[i],
        envOf(scenarios[i]),
        warnings,
      );
      const withoutLog = (trace: Trace) =>
        JSON.stringify({
          ...trace,
          turns: trace.turns.map((t) => ({ ...t, warnings: [] })),
        });
      expect(withoutLog(actual)).toBe(withoutLog(expected[i].trace));
    }
    expect(closing.length).toBeGreaterThan(0);
  });

  // Controles negativos: a bateria precisa reprovar uma versão errada.
  it("reprova o serviço com o contador ignorado (limite inalcançável)", async () => {
    const mismatches = await countMismatches({
      env: (s) => ({
        ...envOf(s),
        noProgress: String(Number.MAX_SAFE_INTEGER),
      }),
    });

    expect(mismatches).toBeGreaterThan(0);
  });

  it("reprova o serviço com o limite deslocado em 1", async () => {
    const mismatches = await countMismatches(
      {
        env: (s) => ({
          ...envOf(s),
          noProgress: String(s.noProgress.limit + 1),
        }),
      },
      (i) => expected[i].cases.includes("encerra por no_progress"),
    );

    expect(mismatches).toBeGreaterThan(0);
  });

  it("reprova o serviço em que a falha do Pinecone conta como turno sem avanço", async () => {
    const mismatches = await countMismatches(
      { countPineconeFailures: true },
      (i) => expected[i].cases.includes("falha do Pinecone não soma nem zera"),
    );

    expect(mismatches).toBeGreaterThan(0);
  });
});
