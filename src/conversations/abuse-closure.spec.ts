import {
  ABUSE_FAREWELL_MESSAGE,
  DEFAULT_ABUSE_BAD_STREAK,
  abuseClosureLogLine,
  getAbuseBadStreakLimit,
  previousLeadContent,
  AbuseClosedEvent,
} from "./abuse-closure";
import { FunnelStep } from "@prisma/client";

describe("abuse-closure", () => {
  const originalEnv = process.env.ABUSE_BAD_STREAK;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.ABUSE_BAD_STREAK;
    } else {
      process.env.ABUSE_BAD_STREAK = originalEnv;
    }
  });

  describe("getAbuseBadStreakLimit", () => {
    it("uses 3 when ABUSE_BAD_STREAK is unset", () => {
      delete process.env.ABUSE_BAD_STREAK;
      expect(DEFAULT_ABUSE_BAD_STREAK).toBe(3);
      expect(getAbuseBadStreakLimit()).toBe(3);
    });

    it.each([
      ["5", 5],
      [" 4 ", 4],
      ["1", 1],
    ])("reads a valid ABUSE_BAD_STREAK (%p)", (value, expected) => {
      process.env.ABUSE_BAD_STREAK = value;
      expect(getAbuseBadStreakLimit()).toBe(expected);
    });

    it.each(["abc", "0", "-2", "2.5", "", "1e2", "0x5"])(
      "falls back to 3 for invalid value %p",
      (value) => {
        process.env.ABUSE_BAD_STREAK = value;
        expect(getAbuseBadStreakLimit()).toBe(3);
      },
    );

    // Inteiro acima do maior inteiro seguro perde precisão e deixaria o limite
    // tão alto que nenhuma conversa encerraria: cai no padrão (limites-criticos.md §Limites críticos).
    it("falls back to 3 for an integer above the safe integer range", () => {
      process.env.ABUSE_BAD_STREAK = "99999999999999999999";
      expect(getAbuseBadStreakLimit()).toBe(3);
    });

    it("reads the variable on every call", () => {
      process.env.ABUSE_BAD_STREAK = "5";
      expect(getAbuseBadStreakLimit()).toBe(5);
      process.env.ABUSE_BAD_STREAK = "2";
      expect(getAbuseBadStreakLimit()).toBe(2);
    });
  });

  describe("previousLeadContent", () => {
    const msg = (id: string, role: string, content: string) => ({
      id,
      role,
      content,
    });

    it("skips no_text messages when choosing the previous message", () => {
      const history = [
        msg("1", "user", "35"),
        msg("2", "assistant", "Resposta"),
        msg("3", "user", "😀"),
        msg("4", "user", "35"),
      ];
      expect(previousLeadContent(history, "4")).toBe("35");
    });

    it("ignores assistant messages and the current message", () => {
      const history = [
        msg("1", "user", "Renato"),
        msg("2", "assistant", "Qual a sua idade?"),
        msg("3", "user", "35"),
        msg("4", "assistant", "Resposta"),
        msg("5", "user", "35"),
      ];
      expect(previousLeadContent(history, "5")).toBe("35");
      expect(previousLeadContent(history, "3")).toBe("Renato");
    });

    it("returns null when there is no previous lead message with text", () => {
      expect(previousLeadContent([msg("1", "user", "Oi")], "1")).toBeNull();
      expect(
        previousLeadContent(
          [msg("1", "user", "😀"), msg("2", "user", "Oi")],
          "2",
        ),
      ).toBeNull();
    });

    it("uses the last user message as current when the id is unknown", () => {
      const history = [
        msg("1", "user", "Renato"),
        msg("2", "assistant", "Qual a sua idade?"),
        msg("3", "user", "35"),
      ];
      expect(previousLeadContent(history, undefined)).toBe("Renato");
      expect(previousLeadContent(history, "inexistente")).toBe("Renato");
    });

    it("returns null for an empty history", () => {
      expect(previousLeadContent([], undefined)).toBeNull();
    });
  });

  describe("abuseClosureLogLine", () => {
    it("formats the closure log line without message content", () => {
      const event: AbuseClosedEvent = {
        conversationId: "abc-123",
        finishedAt: new Date("2026-12-04T12:00:00.000Z"),
        funnelStep: FunnelStep.collect_purchase_reason,
        rule: "repetition",
        streak: 3,
      };
      expect(abuseClosureLogLine(event)).toBe(
        "Conversa encerrada por abuso conversationId=abc-123 funnelStep=collect_purchase_reason rule=repetition streak=3",
      );
    });
  });

  it("keeps the farewell text from the PRD", () => {
    expect(ABUSE_FAREWELL_MESSAGE).toBe(
      "Parece que não estamos conseguindo avançar por aqui, então vou encerrar este atendimento. 😊\n\nQuando quiser conversar de verdade sobre o seu imóvel, é só começar uma nova conversa. Até logo!",
    );
  });
});
