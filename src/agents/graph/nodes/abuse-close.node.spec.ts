import { FunnelStep } from "@prisma/client";
import { abuseCloseNode, shouldCloseForNoProgress } from "./abuse-close.node";
import { ConversationState } from "../../state/conversation-state";

describe("abuse-close node", () => {
  const base: ConversationState = {
    phoneNumber: "5511900000000",
    messages: [{ role: "user", content: "oi" }],
    name: null,
    age: null,
    purchaseReason: null,
    qualified: null,
    funnelStep: FunnelStep.collect_name,
    turnStartStep: FunnelStep.collect_name,
    noProgressTurns: 5,
    noProgressLimit: 6,
  };

  describe("shouldCloseForNoProgress", () => {
    it("encerra quando a etapa não mudou e o contador + 1 alcança o limite", () => {
      expect(shouldCloseForNoProgress(base)).toBe(true);
      // acima do limite (contador deixado no limite por turnos simultâneos)
      expect(shouldCloseForNoProgress({ ...base, noProgressTurns: 6 })).toBe(
        true,
      );
    });

    it("não encerra com o contador em limite - 2 ou menos", () => {
      expect(shouldCloseForNoProgress({ ...base, noProgressTurns: 4 })).toBe(
        false,
      );
      expect(shouldCloseForNoProgress({ ...base, noProgressTurns: 0 })).toBe(
        false,
      );
    });

    it("não encerra quando a etapa mudou no turno", () => {
      expect(
        shouldCloseForNoProgress({
          ...base,
          funnelStep: FunnelStep.collect_age,
        }),
      ).toBe(false);
    });

    it("não encerra sem limite ou sem etapa inicial", () => {
      expect(
        shouldCloseForNoProgress({ ...base, noProgressLimit: undefined }),
      ).toBe(false);
      expect(
        shouldCloseForNoProgress({ ...base, turnStartStep: undefined }),
      ).toBe(false);
    });

    it("trata contador ausente como zero", () => {
      expect(
        shouldCloseForNoProgress({
          ...base,
          noProgressTurns: undefined,
          noProgressLimit: 1,
        }),
      ).toBe(true);
      expect(
        shouldCloseForNoProgress({ ...base, noProgressTurns: undefined }),
      ).toBe(false);
    });
  });

  describe("abuseCloseNode", () => {
    it("devolve a regra no_progress e nenhuma resposta", () => {
      expect(abuseCloseNode()).toEqual({ closureRule: "no_progress" });
    });
  });
});
