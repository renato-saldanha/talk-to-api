import { HttpException } from "@nestjs/common";
import { isProviderError, mapProviderError } from "./provider-errors";

describe("provider-errors", () => {
  it("maps 429 to Too Many Requests", () => {
    const mapped = mapProviderError({ status: 429, message: "quota" });
    expect(mapped?.getStatus()).toBe(429);
    expect(mapped?.message).toContain("cota gratuita");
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

  it("passes through HttpException and ignores other errors", () => {
    const http = new HttpException("x", 418);
    expect(mapProviderError(http)).toBe(http);
    expect(mapProviderError(new Error("boom"))).toBeNull();
    expect(isProviderError(new Error("boom"))).toBe(false);
    expect(isProviderError({ status: 429 })).toBe(true);
  });
});
