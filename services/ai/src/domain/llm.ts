import type { AiTurn } from "@alegra-free-lunch/shared";
import type { ToolSpec } from "./tools";

/**
 * Contrato con el modelo de lenguaje, sin depender del proveedor (ADR-16). El agente y las tools
 * solo conocen esta interfaz; Claude y Gemini la implementan en `src/infra/llm`.
 */
export interface ToolCall {
  /** Id que devuelve el proveedor para emparejar el resultado (Gemini puede no darlo). */
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ToolOutcome {
  call: ToolCall;
  /** JSON con el resultado, o el mensaje de error para que el modelo corrija. */
  content: string;
  isError: boolean;
}

/** Lo que decidió el modelo en un paso. `model` y `usage` van al log. */
export type LlmTurn = (
  | { kind: "tool_calls"; calls: ToolCall[] }
  | { kind: "final"; text: string }
  | { kind: "refusal" }
  | { kind: "truncated" }
) & { model?: string; usage?: unknown };

/** Una conversación en curso: guarda la transcripción en el formato de su proveedor. */
export interface LlmConversation {
  next(options: { timeoutMs: number }): Promise<LlmTurn>;
  /** Resultados de todas las tool calls del último paso, en un solo mensaje. */
  addToolResults(results: ToolOutcome[]): void;
}

export interface LlmStart {
  system: string;
  tools: ToolSpec[];
  history: AiTurn[];
  /** Bloques del mensaje actual del gerente (contexto de fecha y la pregunta). */
  userText: string[];
}

export interface LlmClient {
  /** Proveedor y modelo, para el log. */
  readonly name: string;
  start(input: LlmStart): LlmConversation;
}

/**
 * El modelo no puede atender ahora: cuota o límite de tasa (429 del plan gratuito de Gemini) o
 * sin tiempo dentro del límite del agente. El handler responde 429 con un mensaje claro.
 */
export class LlmBusyError extends Error {}

/** Lo que ve el gerente cuando el modelo está ocupado (ADR-16). */
export const BUSY_MESSAGE = "El asistente está ocupado, intenta en un minuto.";
