import {
  ScoredCase,
  cosineSimilarity,
  summarize,
  topScore,
} from "./threshold-eval";

describe("threshold-eval", () => {
  describe("cosineSimilarity", () => {
    it("is 1 for vectors in the same direction", () => {
      expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    });

    it("is 0 for orthogonal vectors", () => {
      expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    });

    it("rejects vectors with different dimensions", () => {
      expect(() => cosineSimilarity([1, 0], [1, 0, 0])).toThrow(
        "dimensões diferentes",
      );
    });
  });

  it("topScore keeps the closest reference", () => {
    expect(
      topScore(
        [1, 0],
        [
          [0, 1],
          [1, 0],
        ],
      ),
    ).toBeCloseTo(1);
  });

  describe("summarize", () => {
    const cases = (scores: Array<[number, "strong" | "weak"]>): ScoredCase[] =>
      scores.map(([score, expected], i) => ({
        text: `caso ${i}`,
        expected,
        score,
      }));

    it("suggests the middle of the gap when the groups separate", () => {
      const s = summarize(
        cases([
          [0.9, "strong"],
          [0.7, "strong"],
          [0.4, "weak"],
          [0.3, "weak"],
        ]),
        0.6,
      );

      expect(s).toEqual({
        minStrong: 0.7,
        maxWeak: 0.4,
        separated: true,
        suggestedThreshold: 0.55,
        hits: 4,
        total: 4,
      });
    });

    it("counts misses and suggests nothing when the groups overlap", () => {
      const s = summarize(
        cases([
          [0.8, "strong"],
          [0.62, "strong"],
          [0.65, "weak"],
          [0.3, "weak"],
        ]),
        0.6,
      );

      expect(s.separated).toBe(false);
      expect(s.suggestedThreshold).toBeNull();
      expect(s.hits).toBe(3);
    });
  });
});
