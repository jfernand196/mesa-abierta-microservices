import {
  LlmBusyError,
  type LlmClient,
  type LlmConversation,
  type LlmStart,
  type LlmTurn,
  type ToolCall,
  type ToolOutcome,
} from "../../domain/llm";
import { ANSWER_SCHEMA } from "../../domain/answer";
import type { ToolSpec } from "../../domain/tools";

/**
 * Modelos del plan gratuito de Gemini, en orden de preferencia: Flash-Lite, que el 16 de noviembre
 * respondió en 1 a 3 s, y Flash de respaldo, que se colgó dos veces en el paso final. Verificados
 * el 15 de noviembre de 2026 en la página de precios de Google AI Studio y con la key del
 * proyecto: gemini-3.8-flash y gemini-3.6-flash también son gratuitos, pero no respondieron en
 * 30 s, más que el límite del agente. Se cambian con GEMINI_MODELS (ADR-16).
 */
export const DEFAULT_GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3-flash-preview"];
/** Un modelo que respondió 429 no se vuelve a intentar durante este tiempo. */
export const EXHAUSTED_FOR_MS = 60_000;
/**
 * Tiempo máximo de un modelo cuando queda otro de respaldo. Un paso normal tarda de 2 a 5 s; el 16
 * de noviembre Flash no respondió en un paso y se llevó los 24 s del agente sin probar Flash-Lite.
 */
export const ATTEMPT_TIMEOUT_MS = 10_000;

const API = "https://generativelanguage.googleapis.com/v1beta/models";
/**
 * Firma comodín que la API de Gemini acepta en vez de un `thoughtSignature` de otro modelo: las
 * firmas son de cada modelo, así que se reemplazan al pasar al de respaldo a mitad de un turno.
 */
const FOREIGN_SIGNATURE = "skip_thought_signature_validator";
const REFUSAL_REASONS = new Set([
  "SAFETY",
  "RECITATION",
  "PROHIBITED_CONTENT",
  "BLOCKLIST",
  "SPII",
  "IMAGE_SAFETY",
]);

interface Part {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
}

interface Content {
  role: "user" | "model";
  parts: Part[];
}

interface GenerateResponse {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: unknown;
}

export class GeminiApiError extends Error {}

/**
 * Modelos agotados (429) compartidos por todas las conversaciones de la Lambda: así una pregunta
 * no repite un modelo que otra acaba de agotar.
 */
export function createModelPool(models: string[], clock: () => number = Date.now) {
  const exhaustedUntil = new Map<string, number>();
  return {
    available: () => models.filter((m) => (exhaustedUntil.get(m) ?? 0) <= clock()),
    exhaust: (model: string) => exhaustedUntil.set(model, clock() + EXHAUSTED_FOR_MS),
  };
}

export type ModelPool = ReturnType<typeof createModelPool>;

/** Gemini no acepta un objeto sin propiedades: las tools sin argumentos van sin `parameters`. */
function declarations(tools: ToolSpec[]) {
  return tools.map(({ name, description, input_schema }) => ({
    name,
    description,
    ...(Object.keys(input_schema.properties).length > 0 ? { parameters: input_schema } : {}),
  }));
}

function toResponse(outcome: ToolOutcome): Part {
  let result: unknown = outcome.content;
  if (!outcome.isError) {
    try {
      result = JSON.parse(outcome.content);
    } catch {
      // Texto plano: va tal cual.
    }
  }
  return {
    functionResponse: {
      ...(outcome.call.id.startsWith("gemini:") ? {} : { id: outcome.call.id }),
      name: outcome.call.name,
      response: outcome.isError ? { error: result } : { result },
    },
  };
}

function toolCallsOf(parts: Part[]): ToolCall[] {
  return parts.flatMap((part, index) =>
    part.functionCall && typeof part.functionCall.name === "string"
      ? [
          {
            id: part.functionCall.id ?? `gemini:${index}`,
            name: part.functionCall.name,
            input: part.functionCall.args ?? {},
          },
        ]
      : [],
  );
}

/** Valida la respuesta (entrada externa) y la traduce al contrato del agente. */
function toTurn(body: GenerateResponse, model: string): { turn: LlmTurn; parts: Part[] } {
  const usage = body.usageMetadata;
  const candidate = body.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const reason = candidate?.finishReason ?? "";
  if (body.promptFeedback?.blockReason || REFUSAL_REASONS.has(reason)) {
    return { turn: { kind: "refusal", model, usage }, parts };
  }
  if (reason === "MAX_TOKENS") return { turn: { kind: "truncated", model, usage }, parts };

  const calls = toolCallsOf(parts);
  if (calls.length > 0) return { turn: { kind: "tool_calls", calls, model, usage }, parts };
  if (reason !== "STOP" && reason !== "") throw new GeminiApiError(`finishReason ${reason}`);
  const text = parts.flatMap((p) => (p.text && !p.thought ? [p.text] : [])).join("");
  return { turn: { kind: "final", text, model, usage }, parts };
}

function initialContents({ history, userText }: LlmStart): Content[] {
  return [
    ...history.map((t): Content => ({
      role: t.role === "user" ? "user" : "model",
      parts: [{ text: t.text }],
    })),
    { role: "user", parts: userText.map((text) => ({ text })) },
  ];
}

/** Las firmas de pensamiento son de cada modelo: al cambiar de modelo, van con el comodín. */
const withForeignSignatures = (contents: Content[]): Content[] =>
  contents.map((c) => ({
    ...c,
    parts: c.parts.map((p) =>
      p.thoughtSignature ? { ...p, thoughtSignature: FOREIGN_SIGNATURE } : p,
    ),
  }));

/** Niveles de razonamiento interno de Gemini 3; "minimal" es el más bajo que aceptan Flash y Flash-Lite. */
export type ThinkingLevel = "minimal" | "low" | "medium" | "high";

export interface GeminiOptions {
  apiKey: () => Promise<string>;
  pool: ModelPool;
  /** Sin valor, el modelo usa el suyo por defecto. */
  thinkingLevel?: ThinkingLevel | undefined;
  fetchFn?: typeof fetch;
  /** Se llama cuando se salta un modelo, para dejarlo en el log. */
  onSkip?: (model: string, reason: SkipReason) => void;
}

export type SkipReason = "quota" | "timeout";

/**
 * Implementación de `LlmClient` con la API de Gemini (ADR-16). Si un modelo responde 429, o no
 * responde en `ATTEMPT_TIMEOUT_MS` habiendo otro de respaldo, se marca agotado por un minuto y se
 * pasa al siguiente; cualquier otro error se reporta. Sin modelos disponibles, o sin tiempo, lanza
 * `LlmBusyError`.
 */
export function createGeminiClient({
  apiKey,
  pool,
  thinkingLevel,
  fetchFn = fetch,
  onSkip,
}: GeminiOptions): LlmClient {
  function skip(model: string, reason: SkipReason) {
    pool.exhaust(model);
    onSkip?.(model, reason);
    return null;
  }

  /** Una llamada a un modelo; `null` si se salta (queda agotado por un minuto). */
  async function generate(model: string, body: object, timeoutMs: number, hasFallback: boolean) {
    let response: Response;
    try {
      response = await fetchFn(`${API}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": await apiKey() },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        if (hasFallback) return skip(model, "timeout");
        throw new LlmBusyError(`${model} no respondió a tiempo`);
      }
      throw error;
    }
    if (response.status === 429) return skip(model, "quota");
    const parsed = (await response.json().catch(() => null)) as GenerateResponse | null;
    if (!response.ok || !parsed) throw new GeminiApiError(`${model} respondió ${response.status}`);
    return toTurn(parsed, model);
  }

  return {
    name: "gemini",
    start(start: LlmStart): LlmConversation {
      const contents = initialContents(start);
      const base = {
        systemInstruction: { parts: [{ text: start.system }] },
        tools: [{ functionDeclarations: declarations(start.tools) }],
        // Structured outputs, como en Claude: sin esto Gemini responde texto libre y sin tabla.
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: ANSWER_SCHEMA,
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
        },
      };
      let lastModel: string | undefined;

      return {
        async next({ timeoutMs }) {
          const deadline = Date.now() + timeoutMs;
          const models = pool.available();
          for (const [index, model] of models.entries()) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) break;
            const hasFallback = index < models.length - 1;
            const switched = lastModel !== undefined && lastModel !== model;
            const body = {
              ...base,
              contents: switched ? withForeignSignatures(contents) : contents,
            };
            const timeout = hasFallback ? Math.min(remaining, ATTEMPT_TIMEOUT_MS) : remaining;
            const result = await generate(model, body, timeout, hasFallback);
            if (!result) continue;
            lastModel = model;
            if (result.turn.kind === "tool_calls") {
              contents.push({ role: "model", parts: result.parts });
            }
            return result.turn;
          }
          throw new LlmBusyError("Todos los modelos de Gemini están agotados o sin tiempo");
        },
        addToolResults(results) {
          contents.push({ role: "user", parts: results.map(toResponse) });
        },
      };
    },
  };
}
