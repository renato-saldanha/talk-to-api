import { Test, TestingModule } from "@nestjs/testing";
import { LangGraphAgentService } from "./langgraph-agent.service";
import { RagService } from "../services/rag.service";
import { FunnelStep } from "@prisma/client";

jest.mock("@langchain/openai", () => ({
  ChatOpenAI: jest.fn().mockImplementation(() => ({
    invoke: jest.fn().mockResolvedValue({ content: '{"name": null}' }),
  })),
  OpenAIEmbeddings: jest.fn(),
}));

describe("LangGraphAgentService", () => {
  let service: LangGraphAgentService;
  let ragService: RagService;

  beforeAll(() => {
    process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "sk-fake";
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LangGraphAgentService,
        {
          provide: RagService,
          useValue: {
            isQualified: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<LangGraphAgentService>(LangGraphAgentService);
    ragService = module.get<RagService>(RagService);
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  it("should process message and return state", async () => {
    jest.spyOn(ragService, "isQualified").mockResolvedValue(true);

    const result = await service.processMessage(
      "5511999999999",
      [{ role: "user", content: "Hello" }],
      {
        name: null,
        age: null,
        purchaseReason: null,
        qualified: null,
        funnelStep: FunnelStep.collect_name,
      },
    );

    expect(result).toBeDefined();
    expect(result.phoneNumber).toBe("5511999999999");
    expect(result.messages).toHaveLength(1);
  });

  describe("encerramento por turnos sem avanço (F07)", () => {
    const idle = {
      name: null,
      age: null,
      purchaseReason: null,
      qualified: null,
      funnelStep: FunnelStep.collect_name,
    };

    it("devolve closureRule nulo e pineconeFailed falso sem limite", async () => {
      const result = await service.processMessage(
        "5511999999999",
        [{ role: "user", content: "oi" }],
        idle,
      );

      expect(result.closureRule).toBeNull();
      expect(result.pineconeFailed).toBe(false);
    });

    it("encerra com no_progress quando o contador + 1 alcança o limite", async () => {
      const result = await service.processMessage(
        "5511999999999",
        [{ role: "user", content: "oi" }],
        { ...idle, noProgressTurns: 5, noProgressLimit: 6 },
      );

      expect(result.closureRule).toBe("no_progress");
      expect(result.response).toBeFalsy();
    });

    it("não encerra abaixo do limite", async () => {
      const result = await service.processMessage(
        "5511999999999",
        [{ role: "user", content: "oi" }],
        { ...idle, noProgressTurns: 4, noProgressLimit: 6 },
      );

      expect(result.closureRule).toBeNull();
    });
  });
});
