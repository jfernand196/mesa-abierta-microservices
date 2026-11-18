import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { AI_LIMITS } from "@alegra-free-lunch/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseAskRequest } from "../src/domain/ask-request";

vi.mock("../src/infra/runtime", () => ({
  readAiRuntime: () => ({ drafts: {}, services: {} }),
  bodyOf: (e: APIGatewayProxyEventV2) => e.body,
}));
vi.mock("../src/infra/llm", () => ({ createLlmClient: () => ({}) }));
vi.mock("../src/infra/rate-limiter", () => ({ createRateLimiter: () => vi.fn() }));
const { createAskHandler } = await import("../src/handlers/ask");
const { BUSY_MESSAGE, LlmBusyError } = await import("../src/domain/llm");

beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const eventWith = (body: object) =>
  ({
    body: JSON.stringify(body),
    requestContext: { requestId: "req-1", http: { sourceIp: "1.2.3.4" } },
  }) as unknown as APIGatewayProxyEventV2;

const handlerWith = (allowed: boolean, ask = vi.fn()) =>
  createAskHandler({ allow: () => Promise.resolve(allowed), ask, now: () => new Date() });

describe("POST /ai/ask", () => {
  it("responde { text, table, draft } con el conversationId", async () => {
    const ask = vi.fn().mockResolvedValue({ text: "Hola", table: null, draft: null });

    const res = await handlerWith(
      true,
      ask,
    )(eventWith({ conversationId: CONVERSATION_ID, question: "¿Qué hay?" }));

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body ?? "")).toEqual({
      conversationId: CONVERSATION_ID,
      text: "Hola",
      table: null,
      draft: null,
    });
  });

  it("rechaza una pregunta demasiado larga y responde 429 al pasar el límite, sin llamar al modelo", async () => {
    const ask = vi.fn();
    const question = "a".repeat(AI_LIMITS.questionMaxLength + 1);

    const long = await handlerWith(
      true,
      ask,
    )(eventWith({ conversationId: CONVERSATION_ID, question }));
    const throttled = await handlerWith(
      false,
      ask,
    )(eventWith({ conversationId: CONVERSATION_ID, question: "hola" }));

    expect(long.statusCode).toBe(400);
    expect(throttled.statusCode).toBe(429);
    expect(ask).not.toHaveBeenCalled();
  });

  it("si el modelo está ocupado (429 del plan gratuito o sin tiempo) responde 429 con un mensaje claro", async () => {
    const ask = vi.fn().mockRejectedValue(new LlmBusyError("cuota"));

    const res = await handlerWith(
      true,
      ask,
    )(eventWith({ conversationId: CONVERSATION_ID, question: "hola" }));

    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body ?? "")).toMatchObject({ error: { message: BUSY_MESSAGE } });
  });
});

describe("historial de POST /ai/ask", () => {
  const turns = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      text: `turno ${i}`,
    }));
  const body = (history: unknown) =>
    JSON.stringify({ conversationId: CONVERSATION_ID, question: "hola", history });

  it("acepta hasta 10 preguntas con sus respuestas y rechaza un turno más", () => {
    expect(AI_LIMITS.historyMaxTurns).toBe(20);
    expect(parseAskRequest(body(turns(20)))).toMatchObject({ question: "hola" });
    expect(parseAskRequest(body(turns(21)))).toMatchObject({ field: "history" });
  });
});
