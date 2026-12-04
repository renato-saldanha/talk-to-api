import { spawnSync } from "child_process";
import * as path from "path";
import { classifyMessage, normalizeMessage } from "./message-classifier";

describe("normalizeMessage", () => {
  it("applies NFC normalization", () => {
    expect(normalizeMessage("café")).toBe("café");
    expect(normalizeMessage("café")).toBe("café");
  });

  it("trims and lowercases", () => {
    expect(normalizeMessage("  Renato ")).toBe("renato");
  });

  it.each(["35   anos", "35 anos", "35\nanos"])(
    "collapses internal whitespace: %j",
    (input) => {
      expect(normalizeMessage(input)).toBe("35 anos");
    },
  );

  it.each(["35!", "35!!!", "35 !", "...35 ?!", "35…", "35;", "35:", ",35"])(
    "strips listed punctuation and whitespace from both edges: %j",
    (input) => {
      expect(normalizeMessage(input)).toBe("35");
    },
  );

  it.each([
    ["35 \u{1F600}", "35 \u{1F600}"],
    ["(35)", "(35)"],
    ["R$ 500 mil", "r$ 500 mil"],
    ["3.5", "3.5"],
  ])(
    "keeps other characters at the edges and punctuation inside: %j",
    (input, expected) => {
      expect(normalizeMessage(input)).toBe(expected);
    },
  );

  it("returns an empty string for edge punctuation only", () => {
    expect(normalizeMessage("...")).toBe("");
  });
});

describe("classifyMessage", () => {
  it.each([
    ["35", "35"],
    ["  Renato ", "renato"],
    ["35!", "35"],
    ["...35 ?!", "35"],
    ["35   anos", "35 anos"],
    ["café", "café"],
  ])(
    "detects repetition after normalization: %j vs %j",
    (content, previous) => {
      expect(classifyMessage(content, previous)).toBe("repetition");
    },
  );

  it.each(["\u{1F600}", "\u{1F44D}\u{1F44D}\u{1F44D}", "(*&%", "???", "..."])(
    "classifies messages without letters or numbers as no_text: %j",
    (content) => {
      expect(classifyMessage(content, null)).toBe("no_text");
      expect(classifyMessage(content, "35")).toBe("no_text");
    },
  );

  it("prefers no_text when both rules apply", () => {
    expect(classifyMessage("\u{1F600}", "\u{1F600}")).toBe("no_text");
    expect(classifyMessage("...", "...")).toBe("no_text");
  });

  it.each([
    ["35 anos", "35"],
    ["35", "Renato"],
    ["Renato", "Oi"],
    ["sim", "35"],
    ["Por que precisa da minha idade?", "Renato"],
    ["R$ 500 mil", "35"],
    ["35 \u{1F600}", "35"],
  ])(
    "accepts reworded and new answers as valid: %j vs %j",
    (content, previous) => {
      expect(classifyMessage(content, previous)).toBe("valid");
    },
  );

  it("treats a missing previous message as the first message", () => {
    expect(classifyMessage("Renato", null)).toBe("valid");
    expect(classifyMessage("35", undefined)).toBe("valid");
    expect(classifyMessage("35")).toBe("valid");
  });

  it.each(["你好", "Привет", "٣٥"])(
    "accepts letters and numbers from any script: %j",
    (content) => {
      expect(classifyMessage(content, null)).toBe("valid");
    },
  );

  it("keeps no state between calls", () => {
    expect(classifyMessage("35", "35")).toBe("repetition");
    expect(classifyMessage("35", null)).toBe("valid");
  });

  it("loads no database or LLM module", () => {
    const modulePath = path.join(__dirname, "message-classifier");
    const script = `
      const { classifyMessage } = require(${JSON.stringify(modulePath)});
      const result = classifyMessage("35", "35");
      const pattern = /[\\\\/](@prisma|@langchain|openai|@pinecone-database)[\\\\/]/;
      const loaded = Object.keys(require.cache).filter((k) => pattern.test(k));
      console.log(result + " " + loaded.length);
    `;
    const env = { ...process.env };
    for (const key of [
      "DATABASE_URL",
      "LLM_API_KEY",
      "OPENAI_API_KEY",
      "PINECONE_API_KEY",
    ]) {
      delete env[key];
    }
    const child = spawnSync(
      process.execPath,
      ["-r", "ts-node/register/transpile-only", "-e", script],
      { env, cwd: process.cwd(), encoding: "utf8" },
    );
    expect(child.status).toBe(0);
    expect(child.stdout.trim()).toBe("repetition 0");
  }, 20000);
});
