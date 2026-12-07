import { FunnelStep } from "@prisma/client";
import { analyzeMessageNode } from "./analyze-message.node";
import { generateResponseNode } from "./generate-response.node";
import { queryPineconeNode } from "./query-pinecone.node";
import { ConversationState } from "../../state/conversation-state";
import { RagService } from "../../../services/rag.service";
import { mapProviderError } from "../../../core/provider-errors";

// Falha do provedor pelo caminho real: o dublê fica só na rede (fetch). O SDK `openai`, o LangChain, a configuração
// de llm-config.ts e os nós rodam de verdade, então o erro que chega a cada nó tem o formato de produção. Com
// OPENAI_BASE_URL definida, llm-config.ts entrega o globalThis.fetch ao SDK.

const ORIGINAL_ENV = process.env;
const ORIGINAL_FETCH = globalThis.fetch;

function respondWith(status: number, body: unknown): jest.Mock {
  const fetchMock = jest.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  return fetchMock;
}

function billingBody(code: string) {
  return {
    error: {
      message:
        "You exceeded your current quota, please check your plan and billing details.",
      type: "insufficient_quota",
      param: null,
      code,
    },
  };
}

const chatState = (): ConversationState => ({
  phoneNumber: "5511900000901",
  messages: [{ role: "user", content: "Meu nome é Joana Teste" }],
  name: null,
  age: null,
  purchaseReason: null,
  qualified: null,
  funnelStep: FunnelStep.collect_name,
});

const reasonState = (): ConversationState => ({
  ...chatState(),
  name: "Joana",
  age: 41,
  purchaseReason: "Quero sair do aluguel com minha família",
  funnelStep: FunnelStep.collect_purchase_reason,
});

const NODES: Array<[string, () => Promise<unknown>]> = [
  ["análise da mensagem", () => analyzeMessageNode(chatState())],
  ["geração da resposta", () => generateResponseNode(chatState())],
  [
    "consulta ao Pinecone (embeddings)",
    () => queryPineconeNode(reasonState(), new RagService()),
  ],
];

// O erro que o nó deixou subir, ou null se ele engoliu a falha e devolveu um estado.
async function rejectionOf(run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    () => null,
    (error: unknown) => error,
  );
}

describe("falha do provedor pelo caminho real (dublê só no fetch)", () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env = {
      ...ORIGINAL_ENV,
      LLM_API_KEY: "sk-sintetica",
      OPENAI_BASE_URL: "http://provedor.invalido/v1",
    };
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
    globalThis.fetch = ORIGINAL_FETCH;
    errorSpy.mockRestore();
  });

  it.each(NODES)(
    "a %s deixa subir o insufficient_quota, que vira 503 de falta de crédito",
    async (_node, run) => {
      const fetchMock = respondWith(429, billingBody("insufficient_quota"));

      const error = await rejectionOf(run);

      expect({
        calledProvider: fetchMock.mock.calls.length > 0,
        httpStatus: mapProviderError(error)?.getStatus(),
      }).toEqual({ calledProvider: true, httpStatus: 503 });
    },
  );

  // Os outros códigos de cobrança não passam pela troca de erro do LangChain: o 429 é tentado de novo
  // (maxRetries: 1) e sai com o status e o code originais.
  it("o credit_balance_exhausted, depois da nova tentativa do LangChain, também vira 503", async () => {
    const fetchMock = respondWith(429, billingBody("credit_balance_exhausted"));

    const error = await rejectionOf(() => analyzeMessageNode(chatState()));

    expect({
      providerCalls: fetchMock.mock.calls.length,
      httpStatus: mapProviderError(error)?.getStatus(),
    }).toEqual({ providerCalls: 2, httpStatus: 503 });
  }, 15000);
});
