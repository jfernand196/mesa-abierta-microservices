import { describe, expect, it, vi } from "vitest";
import { ANSWER_SCHEMA } from "../src/domain/answer";
import { LlmBusyError } from "../src/domain/llm";
import { TOOL_SPECS } from "../src/domain/tools";
import {
  createGeminiClient,
  createModelPool,
  EXHAUSTED_FOR_MS,
  GeminiApiError,
  type ThinkingLevel,
} from "../src/infra/llm/gemini";

const START = { system: "s", tools: TOOL_SPECS, history: [], userText: ["¿Qué hay?"] };
const answer = (text: string) =>
  new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] }),
    { status: 200 },
  );
const quota = () => new Response(JSON.stringify({ error: { code: 429 } }), { status: 429 });

const modelOf = (call: unknown[]) => String(call[0]).match(/models\/(.+):generateContent/)?.[1];

function setup(responses: (() => Response)[], thinkingLevel?: ThinkingLevel) {
  let now = 0;
  const fetchFn = vi.fn(() => Promise.resolve((responses.shift() ?? (() => answer("ok")))()));
  const pool = createModelPool(["flash", "flash-lite"], () => now);
  const client = createGeminiClient({
    apiKey: () => Promise.resolve("k"),
    pool,
    thinkingLevel,
    fetchFn,
  });
  const ask = () => client.start(START).next({ timeoutMs: 24_000 });
  return { ask, fetchFn, advance: (ms: number) => (now += ms) };
}

const sentConfig = (call: unknown[]) =>
  (JSON.parse(String((call[1] as { body: string }).body)) as { generationConfig: object })
    .generationConfig;

describe("razonamiento interno de Gemini", () => {
  it("envía el nivel configurado en thinkingConfig", async () => {
    const { ask, fetchFn } = setup([() => answer("hola")], "minimal");
    await ask();
    expect(sentConfig(fetchFn.mock.calls[0] ?? [])).toMatchObject({
      thinkingConfig: { thinkingLevel: "minimal" },
    });
  });

  it("sin nivel no manda thinkingConfig: el modelo usa el suyo", async () => {
    const { ask, fetchFn } = setup([() => answer("hola")]);
    await ask();
    expect(sentConfig(fetchFn.mock.calls[0] ?? [])).not.toHaveProperty("thinkingConfig");
  });
});

describe("cliente de Gemini con modelos de respaldo", () => {
  it("con 429 pasa al siguiente modelo y recuerda por un minuto que el primero está agotado", async () => {
    const { ask, fetchFn, advance } = setup([quota, () => answer("hola")]);

    const first = await ask();
    const second = await ask();
    advance(EXHAUSTED_FOR_MS);
    await ask();

    expect(first).toMatchObject({ kind: "final", text: "hola", model: "flash-lite" });
    expect(second).toMatchObject({ model: "flash-lite" });
    expect(fetchFn.mock.calls.map(modelOf)).toEqual(["flash", "flash-lite", "flash-lite", "flash"]);
  });

  it("solo el 429 cambia de modelo: otro error se reporta, y sin modelos libres está ocupado", async () => {
    const failing = setup([() => new Response("{}", { status: 500 })]);
    await expect(failing.ask()).rejects.toThrow(GeminiApiError);
    expect(failing.fetchFn).toHaveBeenCalledTimes(1);

    const exhausted = setup([quota, quota]);
    await expect(exhausted.ask()).rejects.toThrow(LlmBusyError);
  });

  it("si un modelo no responde a tiempo pasa al de respaldo; si es el último, está ocupado", async () => {
    const timeout = () => {
      throw new DOMException("timeout", "TimeoutError");
    };
    const { ask, fetchFn } = setup([timeout, () => answer("hola")]);

    await expect(ask()).resolves.toMatchObject({
      kind: "final",
      text: "hola",
      model: "flash-lite",
    });
    expect(fetchFn.mock.calls.map(modelOf)).toEqual(["flash", "flash-lite"]);

    const slow = setup([quota, timeout]);
    await expect(slow.ask()).rejects.toThrow(LlmBusyError);
  });

  it("pide la respuesta final con el schema de { text, table }", async () => {
    const { ask, fetchFn } = setup([]);

    await ask();

    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: ANSWER_SCHEMA },
    });
  });
});
