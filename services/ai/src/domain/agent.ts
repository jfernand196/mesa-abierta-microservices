import type { Logger, OrderDraft } from "@alegra-free-lunch/shared";
import { parseAnswer, type Answer } from "./answer";
import type { ValidAskRequest } from "./ask-request";
import { BUSY_MESSAGE, type LlmClient, type ToolCall, type ToolOutcome } from "./llm";
import { SYSTEM_PROMPT } from "./prompt";
import { runTool, TOOL_SPECS, ToolInputError, type ToolPorts } from "./tools";

/** Llamadas máximas al modelo por pregunta (PLANNING §7.2: límite de pasos del agente). */
export const MAX_AGENT_STEPS = 6;
/** API Gateway corta a los 30 s: el agente responde antes, con lo que tenga. */
export const AGENT_DEADLINE_MS = 24_000;

export interface AgentDeps {
  llm: LlmClient;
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
  deadline: BUSY_MESSAGE,
  refusal: "No puedo ayudar con eso. Puedo responder sobre inventario, órdenes, compras y recetas.",
  truncated: "La respuesta quedó incompleta. Intenta con una pregunta más concreta.",
};

function dateContext(now: Date): string {
  const today = now.toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    dateStyle: "full",
    timeStyle: "short",
  });
  return `Fecha y hora actual en Bogotá: ${today} (${now.toISOString()}).`;
}

/** Ejecuta una tool call y la deja en el log con tool, input, duración y conversationId. */
async function execute(
  deps: AgentDeps,
  ports: ToolPorts,
  call: ToolCall,
  conversationId: string,
): Promise<ToolOutcome> {
  const started = deps.clock();
  const log = deps.logger.child({ conversationId });
  const fields = { tool: call.name, input: call.input };
  try {
    const result = await runTool(call.name, call.input, ports, new Date(started));
    log.info("tool call", { ...fields, durationMs: deps.clock() - started, ok: true });
    return { call, content: JSON.stringify(result), isError: false };
  } catch (error) {
    const invalid = error instanceof ToolInputError;
    log[invalid ? "warn" : "error"]("tool call", {
      ...fields,
      durationMs: deps.clock() - started,
      ok: false,
      error,
    });
    const content = invalid
      ? error.message
      : "El servicio no respondió; no hay datos para esta consulta.";
    return { call, content, isError: true };
  }
}

/**
 * Agente con tool use (ADR-07): el modelo elige tools, el backend las ejecuta contra las APIs de
 * los servicios y el modelo redacta con esos datos. No depende del proveedor del modelo (ADR-16).
 */
export function createAgent(deps: AgentDeps) {
  return async function ask(req: ValidAskRequest): Promise<AgentResult> {
    const log = deps.logger.child({ conversationId: req.conversationId, llm: deps.llm.name });
    const deadline = deps.clock() + AGENT_DEADLINE_MS;
    const conversation = deps.llm.start({
      system: SYSTEM_PROMPT,
      tools: TOOL_SPECS,
      history: req.history,
      userText: [dateContext(new Date(deps.clock())), req.question],
    });
    let draft: OrderDraft | null = null;
    // El modelo ve la hora de vencimiento en Bogotá; la UI recibe el borrador tal cual (ISO).
    const ports: ToolPorts = {
      ...deps.ports,
      createDraft: async (dishes) => (draft = await deps.ports.createDraft(dishes)),
    };

    for (let step = 1; step <= MAX_AGENT_STEPS; step++) {
      const remaining = deadline - deps.clock();
      if (remaining <= 0) {
        log.warn("agent deadline reached", { step, deadlineMs: AGENT_DEADLINE_MS });
        return { text: FALLBACK_TEXT.deadline, table: null, draft };
      }

      const modelStarted = deps.clock();
      const turn = await conversation.next({ timeoutMs: remaining });
      log.info("agent step", {
        step,
        outcome: turn.kind,
        model: turn.model,
        durationMs: deps.clock() - modelStarted,
        usage: turn.usage,
      });

      if (turn.kind === "final") {
        // Qué modelo respondió cada pregunta (con Gemini puede ser el de respaldo).
        log.info("agent answered", { model: turn.model, steps: step });
        return { ...parseAnswer(turn.text), draft };
      }
      if (turn.kind !== "tool_calls") return { text: FALLBACK_TEXT[turn.kind], table: null, draft };

      // En paralelo, y todos los resultados en un solo mensaje.
      conversation.addToolResults(
        await Promise.all(turn.calls.map((call) => execute(deps, ports, call, req.conversationId))),
      );
    }

    log.warn("agent step limit reached", { maxSteps: MAX_AGENT_STEPS });
    return { text: FALLBACK_TEXT.steps, table: null, draft };
  };
}
