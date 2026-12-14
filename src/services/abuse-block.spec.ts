import {
  ABUSE_BLOCK_KEY_PREFIX,
  ABUSE_STRIKE_KEY_PREFIX,
  DEFAULT_ABUSE_BLOCK_DAYS,
  DEFAULT_ABUSE_STRIKES_TO_BLOCK,
  blockKey,
  blockLogLine,
  buildBlockMessage,
  getAbuseBlockDays,
  getAbuseStrikesToBlock,
  getContactEmail,
  strikeFailureLogLine,
  strikeKey,
  strikeKeyPrefix,
  strikeLogLine,
} from "./abuse-block";

const HASH = "0a45682780019ce2";
const FIRST_PARAGRAPH =
  "Seu IP foi bloqueado por insistência em conversas que não avançam. 🙏";
const LAST_PARAGRAPH = "Obrigada pela compreensão!";

describe("abuse-block", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.ABUSE_STRIKES_TO_BLOCK;
    delete process.env.ABUSE_BLOCK_DAYS;
    delete process.env.CONTACT_EMAIL;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("tem os padrões de 3 strikes e 7 dias", () => {
    expect(DEFAULT_ABUSE_STRIKES_TO_BLOCK).toBe(3);
    expect(DEFAULT_ABUSE_BLOCK_DAYS).toBe(7);
  });

  describe.each([
    {
      name: "ABUSE_STRIKES_TO_BLOCK",
      read: getAbuseStrikesToBlock,
      fallback: 3,
    },
    { name: "ABUSE_BLOCK_DAYS", read: getAbuseBlockDays, fallback: 7 },
  ])("$name", ({ name, read, fallback }) => {
    it.each([
      ["2", 2],
      [" 2 ", 2],
      ["1", 1],
      ["10", 10],
      ["\t4\n", 4],
    ])("lê o valor válido %j como %i", (raw, expected) => {
      process.env[name] = raw;
      expect(read()).toBe(expected);
    });

    it.each([
      ["abc"],
      ["0"],
      ["-2"],
      ["2.5"],
      [""],
      ["   "],
      ["1e2"],
      ["0x5"],
      ["+3"],
      ["99999999999999999999"],
    ])("cai no padrão com o valor inválido %j", (raw) => {
      process.env[name] = raw;
      expect(read()).toBe(fallback);
    });

    it("cai no padrão com a variável ausente", () => {
      delete process.env[name];
      expect(read()).toBe(fallback);
    });

    it("lê a variável a cada chamada", () => {
      process.env[name] = "5";
      expect(read()).toBe(5);
      process.env[name] = "6";
      expect(read()).toBe(6);
    });
  });

  describe("buildBlockMessage", () => {
    it("monta a mensagem com o email de contato", () => {
      process.env.CONTACT_EMAIL = "contato@example.com";
      expect(buildBlockMessage()).toBe(
        `${FIRST_PARAGRAPH}\n\nSe acha que foi um engano, fale comigo em contato@example.com.\n\n${LAST_PARAGRAPH}`,
      );
    });

    it("ignora os espaços nas pontas do email", () => {
      process.env.CONTACT_EMAIL = " contato@example.com ";
      expect(getContactEmail()).toBe("contato@example.com");
      expect(buildBlockMessage()).toContain(
        "fale comigo em contato@example.com.",
      );
    });

    it.each([[undefined], [""], ["   "]])(
      "omite a linha de contato com CONTACT_EMAIL %j e deixa o resto igual",
      (raw) => {
        if (raw === undefined) delete process.env.CONTACT_EMAIL;
        else process.env.CONTACT_EMAIL = raw;
        expect(getContactEmail()).toBeUndefined();
        expect(buildBlockMessage()).toBe(
          `${FIRST_PARAGRAPH}\n\n${LAST_PARAGRAPH}`,
        );
      },
    );

    it("nunca leva o prefixo Erro:", () => {
      process.env.CONTACT_EMAIL = "contato@example.com";
      expect(buildBlockMessage().startsWith("Erro:")).toBe(false);
      expect(buildBlockMessage().startsWith(FIRST_PARAGRAPH)).toBe(true);
    });
  });

  describe("chaves de usage_counters", () => {
    it("monta a chave do strike, a do prefixo e a do bloqueio", () => {
      expect(ABUSE_STRIKE_KEY_PREFIX).toBe("abuse-strike:");
      expect(ABUSE_BLOCK_KEY_PREFIX).toBe("abuse-block:");
      expect(strikeKey(HASH, "conv-1")).toBe(`abuse-strike:${HASH}:conv-1`);
      expect(strikeKeyPrefix(HASH)).toBe(`abuse-strike:${HASH}:%`);
      expect(blockKey(HASH)).toBe(`abuse-block:${HASH}`);
    });
  });

  describe("linhas de log", () => {
    it("escreve o strike só com hash, número e id da conversa", () => {
      expect(strikeLogLine(HASH, 2, "conv-1")).toBe(
        `Strike de abuso registrado ipHash=${HASH} strikes=2 conversationId=conv-1`,
      );
    });

    it("escreve o bloqueio com o momento em ISO 8601 UTC e os dias", () => {
      expect(blockLogLine(HASH, new Date("2026-12-09T14:00:00.000Z"), 7)).toBe(
        `IP bloqueado por abuso ipHash=${HASH} blockedAt=2026-12-09T14:00:00.000Z days=7`,
      );
    });

    it("escreve a falha do strike só com hash e id da conversa", () => {
      expect(strikeFailureLogLine(HASH, "conv-1")).toBe(
        `Falha ao registrar o strike de abuso ipHash=${HASH} conversationId=conv-1`,
      );
    });
  });
});
