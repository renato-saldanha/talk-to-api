import { validateEnvironment } from "./env-validator";

describe("EnvValidator", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("should validate successfully when all required vars are present", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.OPENAI_API_KEY = "sk-test123";
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).not.toThrow();
  });

  it("should throw error when DATABASE_URL is missing", () => {
    delete process.env.DATABASE_URL;
    process.env.OPENAI_API_KEY = "sk-test123";
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).toThrow(
      "Missing required environment variables",
    );
  });

  it("should throw error when DATABASE_URL format is invalid", () => {
    process.env.DATABASE_URL = "invalid-url";
    process.env.OPENAI_API_KEY = "sk-test123";
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).toThrow(
      "DATABASE_URL must be a valid PostgreSQL connection string",
    );
  });

  it("should throw error when OPENAI_API_KEY format is invalid", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.OPENAI_API_KEY = "invalid-key";
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).toThrow(
      "OPENAI_API_KEY must be a valid OpenAI API key",
    );
  });

  it("should throw error when PINECONE_API_KEY format is invalid", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.OPENAI_API_KEY = "sk-test123";
    process.env.PINECONE_API_KEY = "invalid-key";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).toThrow(
      "PINECONE_API_KEY must be a valid Pinecone API key",
    );
  });

  it("should accept a non-OpenAI key when a custom base URL is set", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    process.env.OPENAI_API_KEY = "AIza-test";
    process.env.OPENAI_BASE_URL =
      "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).not.toThrow();
  });

  it("should accept LLM_API_KEY as the model key", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    delete process.env.OPENAI_API_KEY;
    process.env.LLM_API_KEY = "AIza-test";
    process.env.OPENAI_BASE_URL =
      "https://generativelanguage.googleapis.com/v1beta/openai/";
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).not.toThrow();
  });

  it("should require a model key (LLM_API_KEY or OPENAI_API_KEY)", () => {
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    delete process.env.OPENAI_API_KEY;
    delete process.env.LLM_API_KEY;
    process.env.PINECONE_API_KEY = "pcsk_test123";
    process.env.PINECONE_INDEX_NAME = "test-index";
    process.env.PINECONE_ENVIRONMENT = "gcp-starter";

    expect(() => validateEnvironment()).toThrow("LLM_API_KEY");
  });

  it("should only require DATABASE_URL on Vercel", () => {
    process.env.VERCEL = "1";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    delete process.env.OPENAI_API_KEY;
    delete process.env.PINECONE_API_KEY;
    delete process.env.PINECONE_INDEX_NAME;
    delete process.env.PINECONE_ENVIRONMENT;
    const warn = jest
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    expect(() => validateEnvironment()).not.toThrow();
    expect(warn).toHaveBeenCalled();

    delete process.env.DATABASE_URL;
    expect(() => validateEnvironment()).toThrow("DATABASE_URL");
    warn.mockRestore();
  });
});
