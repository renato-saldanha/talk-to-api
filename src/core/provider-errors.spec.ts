import { HttpException } from "@nestjs/common";
import { APIError } from "openai";
import { AsyncCaller } from "@langchain/core/utils/async_caller";
import {
  failureLogLine,
  isProviderError,
  mapProviderError,
} from "./provider-errors";

// Textos escritos aqui, e não importados, para o teste não derivar o esperado do código sob teste.
const NO_CREDIT =
  "Demonstração temporariamente indisponível: o provedor de IA está sem crédito. Tente novamente mais tarde.";
const RATE_LIMIT =
  "O provedor de IA está recebendo muitas requisições agora. Tente novamente em alguns minutos.";

// Erro como o SDK `openai` o monta a partir da resposta HTTP do provedor.
function providerError(status: number, body: Record<string, unknown>) {
  return APIError.generate(status, { error: body }, undefined, {});
}

const QUOTA_BODY = {
  message:
    "You exceeded your current quota, please check your plan and billing details.",
  type: "insufficient_quota",
  param: null,
  code: "insufficient_quota",
};

// O LangChain troca o 429 `insufficient_quota` por outro erro antes de devolvê-lo (AsyncCaller do @langchain/core).
async function throughLangChain(error: unknown): Promise<unknown> {
  return new AsyncCaller({ maxRetries: 1 })
    .call(() => Promise.reject(error))
    .then(
      () => {
        throw new Error("o AsyncCaller deveria ter rejeitado");
      },
      (rejected: unknown) => rejected,
    );
}

describe("provider-errors", () => {
  describe("falta de crédito e limite de gasto", () => {
    it("o LangChain entrega o insufficient_quota sem status, só com o nome InsufficientQuotaError", async () => {
      const error = (await throughLangChain(
        providerError(429, QUOTA_BODY),
      )) as Error;
      expect({ name: error.name, hasStatus: "status" in error }).toEqual({
        name: "InsufficientQuotaError",
        hasStatus: false,
      });
    });

    it("responde 503 de falta de crédito ao InsufficientQuotaError que o LangChain entrega", async () => {
      const error = await throughLangChain(providerError(429, QUOTA_BODY));
      const mapped = mapProviderError(error);
      expect([mapped?.getStatus(), mapped?.message]).toEqual([503, NO_CREDIT]);
    });

    // Códigos de cobrança da documentação da OpenAI (guides/error-codes e guides/spend-limits), todos com 429.
    it.each([
      "insufficient_quota",
      "credit_balance_exhausted",
      "organization_spend_limit_exceeded",
      "project_spend_limit_exceeded",
      "api_key_spend_limit_exceeded",
      "organization_usage_limit_exceeded",
    ])("responde 503 de falta de crédito ao 429 com code %s", (code) => {
      const mapped = mapProviderError(
        providerError(429, {
          message: "Synthetic billing error.",
          type: null,
          code,
        }),
      );
      expect([mapped?.getStatus(), mapped?.message]).toEqual([503, NO_CREDIT]);
    });

    it("responde 503 de falta de crédito ao 429 com type insufficient_quota e code desconhecido", () => {
      const mapped = mapProviderError(
        providerError(429, {
          message: "Synthetic billing error.",
          type: "insufficient_quota",
          code: "codigo_novo_de_cobranca",
        }),
      );
      expect([mapped?.getStatus(), mapped?.message]).toEqual([503, NO_CREDIT]);
    });

    // Formato relatado no fórum da OpenAI: 400, invalid_request_error.
    it("responde 503 de falta de crédito ao 400 billing_hard_limit_reached", () => {
      const mapped = mapProviderError(
        providerError(400, {
          message: "Billing hard limit has been reached",
          type: "invalid_request_error",
          param: null,
          code: "billing_hard_limit_reached",
        }),
      );
      expect([mapped?.getStatus(), mapped?.message]).toEqual([503, NO_CREDIT]);
    });
  });

  describe("rate limit", () => {
    it("responde 429 com o texto neutro ao rate limit da OpenAI", () => {
      const mapped = mapProviderError(
        providerError(429, {
          message:
            "Rate limit reached for gpt-4o-mini in organization org-sintetica on requests per min (RPM): Limit 3, Used 3, Requested 1.",
          type: "requests",
          param: null,
          code: "rate_limit_exceeded",
        }),
      );
      expect([mapped?.getStatus(), mapped?.message]).toEqual([429, RATE_LIMIT]);
    });

    it("responde 429 ao rate limit do Gemini, que traz o code numérico", () => {
      const mapped = mapProviderError(
        providerError(429, {
          code: 429,
          message: "Resource has been exhausted (e.g. check quota).",
          status: "RESOURCE_EXHAUSTED",
        }),
      );
      expect(mapped?.getStatus()).toBe(429);
    });

    it("responde 429 a um erro só com status 429", () => {
      const mapped = mapProviderError({ status: 429, message: "quota" });
      expect([mapped?.getStatus(), mapped?.message]).toEqual([429, RATE_LIMIT]);
    });
  });

  it("maps 401 and 403 to Service Unavailable", () => {
    expect(mapProviderError({ status: 401 })?.getStatus()).toBe(503);
    expect(mapProviderError({ status: 403 })?.getStatus()).toBe(503);
  });

  it("maps missing key messages to Service Unavailable", () => {
    expect(
      mapProviderError(
        new Error("OpenAI or Azure OpenAI API key not found"),
      )?.getStatus(),
    ).toBe(503);
    expect(
      mapProviderError(
        new Error(
          "The client configuration must contain required values for apiKey",
        ),
      )?.getStatus(),
    ).toBe(503);
  });

  it.each([
    "400 Please pass a valid API key",
    "400 API key not valid. Please pass a valid API key.",
  ])("maps the Gemini invalid key error (400) to 503: %s", (message) => {
    const mapped = mapProviderError(
      Object.assign(new Error(message), { status: 400 }),
    );
    expect(mapped?.getStatus()).toBe(503);
  });

  it("does not treat other 400 errors as key problems", () => {
    expect(
      mapProviderError(
        Object.assign(new Error("400 Unsupported value: temperature"), {
          status: 400,
        }),
      ),
    ).toBeNull();
  });

  it("não traduz erro 500 nem falha de conexão do provedor", () => {
    const serverError = providerError(500, {
      message: "The server had an error while processing your request.",
      type: "server_error",
    });
    const connection = APIError.generate(
      undefined,
      undefined,
      "Connection error.",
      undefined,
    );
    expect([
      mapProviderError(serverError),
      mapProviderError(connection),
    ]).toEqual([null, null]);
  });

  it("passes through HttpException and ignores other errors", () => {
    const http = new HttpException("x", 418);
    expect(mapProviderError(http)).toBe(http);
    expect(mapProviderError(new Error("boom"))).toBeNull();
    expect(isProviderError(new Error("boom"))).toBe(false);
    expect(isProviderError({ status: 429 })).toBe(true);
  });

  describe("linha de log da falha", () => {
    it("registra a classe, o status, o code e o type do erro do provedor", () => {
      expect(
        failureLogLine("Contexto", providerError(429, QUOTA_BODY), 503),
      ).toBe(
        "Contexto name=RateLimitError status=429 code=insufficient_quota type=insufficient_quota httpStatus=503",
      );
    });

    it("registra o InsufficientQuotaError pelo nome, sem status nem code", async () => {
      const error = await throughLangChain(providerError(429, QUOTA_BODY));
      expect(failureLogLine("Contexto", error)).toBe(
        "Contexto name=InsufficientQuotaError status=- code=- type=-",
      );
    });

    it("registra o code numérico do Gemini", () => {
      const error = providerError(429, {
        code: 429,
        message: "Resource has been exhausted (e.g. check quota).",
        status: "RESOURCE_EXHAUSTED",
      });
      expect(failureLogLine("Contexto", error)).toBe(
        "Contexto name=RateLimitError status=429 code=429 type=-",
      );
    });

    it("registra um valor que não é erro sem quebrar", () => {
      expect(failureLogLine("Contexto", undefined)).toBe(
        "Contexto name=- status=- code=- type=-",
      );
    });
  });

  // Classe: qualquer erro, com qualquer conteúdo nos campos, produz uma linha só com tokens seguros. Lote gerado por
  // semente fixa, com mensagem, code, type e name hostis (chave, texto do lead, espaços e quebras de linha).
  describe("linha de log com entrada hostil", () => {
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

    const LEAD_TEXTS = [
      "Meu nome é Joana Teste",
      "tenho 41 anos",
      "quero sair do aluguel com minha família",
    ];
    const SAFE_TOKENS = [
      "insufficient_quota",
      "rate_limit_exceeded",
      "server_error",
      "P2002",
      "ECONNRESET",
    ];

    const random = createRandom(20261207);
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];

    const cases = Array.from({ length: 300 }, (_, i) => {
      const secret = `sk-sintetica-${Math.floor(random() * 1e9)}`;
      const lead = pick(LEAD_TEXTS);
      const hostile = `${lead} ${secret}\nlinha=injetada`;
      const safeCode = random() < 0.5;
      const code = safeCode ? pick(SAFE_TOKENS) : hostile;
      const status = random() < 0.5 ? 429 : `${hostile} 429`;
      const error = Object.assign(new Error(`${status} ${hostile}`), {
        name: random() < 0.5 ? "Error" : hostile,
        status,
        code,
        type: random() < 0.5 ? "requests" : hostile,
        error: { message: hostile, code, type: hostile },
      });
      return { i, secret, lead, error, safeCode, code };
    });

    it("nunca leva a chave, o texto do lead nem a mensagem para a linha", () => {
      const leaks = cases.filter(({ secret, lead, error }) => {
        const line = failureLogLine("Contexto", error, 503);
        return (
          line.includes(secret) ||
          line.includes(lead) ||
          line.includes("\n") ||
          line.includes("injetada")
        );
      });
      expect(leaks.map(({ i }) => i)).toEqual([]);
    });

    it("mantém o code quando ele é um token seguro", () => {
      const safe = cases.filter(({ safeCode }) => safeCode);
      const missing = safe.filter(
        ({ error, code }) =>
          !failureLogLine("Contexto", error).includes(` code=${code} `),
      );
      expect(safe.length).toBeGreaterThan(100);
      expect(missing.map(({ i }) => i)).toEqual([]);
    });

    // Segredo que respeita o formato de token: o filtro de formato sozinho o deixaria passar. Prefixos das chaves da
    // OpenAI, do Pinecone, do Google (Gemini) e da Groq, com o restante gerado pela mesma semente.
    const KEY_PREFIXES = ["sk-", "sk-proj-", "pcsk_", "AIza", "gsk_"];
    const randomChunk = () => Math.floor(random() * 36 ** 6).toString(36);
    const shapedSecrets = KEY_PREFIXES.flatMap((prefix) =>
      Array.from(
        { length: 20 },
        () => `${prefix}${randomChunk()}${randomChunk()}`,
      ),
    );

    it("os segredos gerados têm formato de token, para o teste seguinte não ser vazio", () => {
      expect(
        shapedSecrets.filter(
          (secret) => !/^[A-Za-z0-9_.:-]{1,64}$/.test(secret),
        ),
      ).toEqual([]);
    });

    it("nunca leva para a linha um segredo com formato de token, em nenhum campo", () => {
      const leaks = shapedSecrets.filter((secret) => {
        const error = Object.assign(new Error(secret), {
          name: secret,
          status: secret,
          code: secret,
          type: secret,
          error: { code: secret, type: secret },
        });
        return failureLogLine("Contexto", error).includes(secret);
      });
      expect(leaks).toEqual([]);
    });

    // O mesmo segredo embutido depois de um separador que o formato de token aceita, ou com maiúsculas trocadas.
    // Derivado dos segredos acima, sem novos sorteios.
    const SEPARATORS = ["Bearer:", "invalid_key_", "key.", "x-"];
    const disguisedSecrets = shapedSecrets.flatMap((secret, i) => {
      const prefix = KEY_PREFIXES.find((p) => secret.startsWith(p)) ?? "";
      return [
        `${SEPARATORS[i % SEPARATORS.length]}${secret}`,
        secret.toUpperCase(),
        `${prefix.toUpperCase()}${secret.slice(prefix.length)}`,
      ];
    });

    it("os segredos disfarçados têm formato de token, para o teste seguinte não ser vazio", () => {
      expect(disguisedSecrets.length).toBe(300);
      expect(
        disguisedSecrets.filter(
          (secret) => !/^[A-Za-z0-9_.:-]{1,64}$/.test(secret),
        ),
      ).toEqual([]);
    });

    it("nunca leva para a linha um segredo embutido ou com maiúsculas trocadas, em nenhum campo", () => {
      const leaks = disguisedSecrets.filter((secret) => {
        const error = Object.assign(new Error(secret), {
          name: secret,
          status: secret,
          code: secret,
          type: secret,
          error: { code: secret, type: secret },
        });
        return failureLogLine("Contexto", error).includes(secret);
      });
      expect(leaks).toEqual([]);
    });

    it("mantém um code legítimo que só contém as letras de um prefixo no meio de uma palavra", () => {
      const legit = ["risk-high", "task-timeout", "disk_full", "whisk-gsk"];
      const dropped = legit.filter(
        (code) =>
          !failureLogLine("Contexto", { status: 429, code }).includes(
            ` code=${code} `,
          ),
      );
      expect(dropped).toEqual([]);
    });

    // O mesmo lado da fronteira, na classe: cada segredo gerado acima colado a uma letra ou dígito, sem novos sorteios.
    // Fica no log por escolha (limite registrado junto do KEY_PREFIX), e o teste reprova a fronteira quebrada em
    // qualquer um dos prefixos.
    const GLUE = "abcxyz019";
    const gluedCodes = shapedSecrets.map(
      (secret, i) => `${GLUE[i % GLUE.length]}${secret}`,
    );

    it("deixa no log o prefixo colado a uma letra ou dígito, em todos os prefixos", () => {
      const dropped = gluedCodes.filter(
        (code) =>
          !failureLogLine("Contexto", { status: 429, code }).includes(
            ` code=${code} `,
          ),
      );
      expect(gluedCodes.length).toBe(100);
      expect(dropped).toEqual([]);
    });
  });
});
