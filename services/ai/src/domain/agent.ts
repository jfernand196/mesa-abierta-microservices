import type {
  BetaMessage,
  BetaMessageParam,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { Logger, OrderDraft } from "@alegra-free-lunch/shared";
import { ANSWER_SCHEMA, parseAnswer, type Answer } from "./answer";
import type { ValidAskRequest } from "./ask-request";
import { SYSTEM_PROMPT } from "./prompt";
import { runTool, TOOL_SPECS, ToolInputError, type ToolPorts } from "./tools";

export const MODEL = "claude-opus-5-5";
/** Llamadas máximas al modelo por pregunta (PLANNING §7.2: límite de pasos del agente). */
export const MAX_AGENT_STEPS = 6;
/** API Gateway corta a los 30 s: el agente responde antes, con lo que tenga. */
export const AGENT_DEADLINE_MS = 24_000;

export type CreateMessage = (
  params: MessageCreateParamsNonStreaming,
  options: { timeout: number },
) => Promise<BetaMessage>;

export interface AgentDeps {
  createMessage: CreateMessage;
  ports: ToolPorts;
  logger: Logger;
  /** Reloj en milisegundos; el deadline y la duración de cada tool salen de aquí. */
  clock: () => number;
}

export interface AgentResult extends Answer {
  draft: OrderDraft | null;
}

const FALLBACK_TEXT = {
  steps: "No alcancé a completar la consulta. Intenta con una pregunta más concreta.",
  deadline: "La consulta tardó demasiado. Intenta de nuevo o con una pregunta más concreta.",
  refusal: "No puedo ayudar con eso. Puedo responder sobre inventario, órdenes, compras y recetas.",
  truncated: "La respuesta quedó incompleta. Intenta con una pregunta más concreta.",
};

function firstMessages({ question, history }: ValidAskRequest, now: Date): BetaMessageParam[] {
  const today = now.toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    dateStyle: "full",
    timeStyle: "short",
  });
  return [
    ...history.map((turn): BetaMessageParam => ({ role: turn.role, content: turn.text })),
    {
      role: "user",
      content: [
        { type: "text", text: `Fecha y hora actual en Bogotá: ${today} (${now.toISOString()}).` },
        { type: "text", text: question },
      ],
    },
  ];
}

const request = (messages: BetaMessageParam[]): MessageCreateParamsNonStreaming => ({
  model: MODEL,
  max_tokens: 16_000,
  // Respuestas de chat: esfuerzo bajo para responder rápido dentro del límite de API Gateway.
  output_config: { effort: "low", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
  // Si el modelo rechaza la solicitud, la API la reintenta con el modelo de respaldo.
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
  system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
  tools: TOOL_SPECS,
  messages,
});

const textOf = (message: BetaMessage) =>
  message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");

/** Ejecuta una tool call y la deja en el log con tool, input, duración y conversationId. */
async function execute(
  deps: AgentDeps,
  block: BetaToolUseBlock,
  conversationId: string,
  onDraft: (draft: OrderDraft) => void,
): Promise<BetaToolResultBlockParam> {
  const started = deps.clock();
  const input = (block.input ?? {}) as Record<string, unknown>;
  try {
    const result = await runTool(block.name, input, deps.ports, new Date(started));
    if (block.name === "propose_order") onDraft((result as { draft: OrderDraft }).draft);
    deps.logger.child({ conversationId }).info("tool call", {
      tool: block.name,
      input,
      durationMs: deps.clock() - started,
      ok: true,
    });
    return { type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result) };
  } catch (error) {
    const invalid = error instanceof ToolInputError;
    deps.logger.child({ conversationId })[invalid ? "warn" : "error"]("tool call", {
      tool: block.name,
      input,
      durationMs: deps.clock() - started,
      ok: false,
      error,
    });
    const message = invalid
      ? error.message
      : "El servicio no respondió; no hay datos para esta consulta.";
    return { type: "tool_result", tool_use_id: block.id, content: message, is_error: true };
  }
}

/**
 * Agente con tool use (ADR-07): el modelo elige tools, el backend las ejecuta contra las APIs de
 * los servicios y el modelo redacta con esos datos. Cada tool call queda en el log con tool,
 * input, duración y conversationId.
 */
export function createAgent(deps: AgentDeps) {
  const log = (conversationId: string) => deps.logger.child({ conversationId });

  return async function ask(req: ValidAskRequest): Promise<AgentResult> {
    const deadline = deps.clock() + AGENT_DEADLINE_MS;
    const messages = firstMessages(req, new Date(deps.clock()));
    let draft: OrderDraft | null = null;

    for (let step = 1; step <= MAX_AGENT_STEPS; step++) {
      const remaining = deadline - deps.clock();
      if (remaining <= 0) return { text: FALLBACK_TEXT.deadline, table: null, draft };

      const response = await deps.createMessage(request(messages), { timeout: remaining });
      log(req.conversationId).info("agent step", {
        step,
        stopReason: response.stop_reason,
        usage: response.usage,
      });

      if (response.stop_reason === "refusal")
        return { text: FALLBACK_TEXT.refusal, table: null, draft };
      if (response.stop_reason === "max_tokens")
        return { text: FALLBACK_TEXT.truncated, table: null, draft };
      if (response.stop_reason !== "tool_use") return { ...parseAnswer(textOf(response)), draft };

      // Se reenvía el contenido completo (incluidos los bloques de thinking) para continuar el turno.
      messages.push({ role: "assistant", content: response.content });
      const calls = response.content.filter((b): b is BetaToolUseBlock => b.type === "tool_use");
      // En paralelo, y todos los resultados en un solo mensaje.
      const results = await Promise.all(
        calls.map((call) => execute(deps, call, req.conversationId, (d) => (draft = d))),
      );
      messages.push({ role: "user", content: results });
    }

    log(req.conversationId).warn("agent step limit reached", { maxSteps: MAX_AGENT_STEPS });
    return { text: FALLBACK_TEXT.steps, table: null, draft };
  };
}
