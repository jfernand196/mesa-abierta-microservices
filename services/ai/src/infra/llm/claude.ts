import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaMessage,
  BetaMessageParam,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { ANSWER_SCHEMA } from "../../domain/answer";
import {
  LlmBusyError,
  type LlmClient,
  type LlmConversation,
  type LlmStart,
  type LlmTurn,
} from "../../domain/llm";

export const CLAUDE_MODEL = "claude-opus-5-5";

export type CreateMessage = (
  params: MessageCreateParamsNonStreaming,
  options: { timeout: number },
) => Promise<BetaMessage>;

function request(start: LlmStart, messages: BetaMessageParam[]): MessageCreateParamsNonStreaming {
  return {
    model: CLAUDE_MODEL,
    max_tokens: 16_000,
    // Respuestas de chat: esfuerzo bajo para responder rápido dentro del límite de API Gateway.
    output_config: { effort: "low", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
    // Si el modelo rechaza la solicitud, la API la reintenta con el modelo de respaldo.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: start.system, cache_control: { type: "ephemeral" } }],
    tools: start.tools,
    messages,
  };
}

function toTurn(message: BetaMessage): LlmTurn {
  const usage = message.usage;
  const model = CLAUDE_MODEL;
  switch (message.stop_reason) {
    case "refusal":
      return { kind: "refusal", model, usage };
    case "max_tokens":
      return { kind: "truncated", model, usage };
    case "tool_use":
      return {
        kind: "tool_calls",
        model,
        usage,
        calls: message.content.flatMap((block) =>
          block.type === "tool_use"
            ? [
                {
                  id: block.id,
                  name: block.name,
                  input: (block.input ?? {}) as Record<string, unknown>,
                },
              ]
            : [],
        ),
      };
    default:
      return {
        kind: "final",
        model,
        usage,
        text: message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""),
      };
  }
}

/** Implementación de `LlmClient` con la API de Claude (ADR-16: alternativa a Gemini). */
export function createClaudeClient(createMessage: CreateMessage): LlmClient {
  return {
    name: `claude:${CLAUDE_MODEL}`,
    start(start): LlmConversation {
      const messages: BetaMessageParam[] = [
        ...start.history.map((t): BetaMessageParam => ({ role: t.role, content: t.text })),
        { role: "user", content: start.userText.map((text) => ({ type: "text", text })) },
      ];
      return {
        async next({ timeoutMs }) {
          let message: BetaMessage;
          try {
            message = await createMessage(request(start, messages), { timeout: timeoutMs });
          } catch (error) {
            if (error instanceof Anthropic.RateLimitError) throw new LlmBusyError(error.message);
            throw error;
          }
          // Se reenvía el contenido completo (incluidos los bloques de thinking) para continuar.
          if (message.stop_reason === "tool_use") {
            messages.push({ role: "assistant", content: message.content });
          }
          return toTurn(message);
        },
        addToolResults(results) {
          messages.push({
            role: "user",
            content: results.map((r) => ({
              type: "tool_result",
              tool_use_id: r.call.id,
              content: r.content,
              ...(r.isError ? { is_error: true } : {}),
            })),
          });
        },
      };
    },
  };
}

/** Cliente real: la API key se resuelve en la primera llamada. */
export function claudeMessages(apiKey: () => Promise<string>): CreateMessage {
  let client: Anthropic | undefined;
  return async (params, { timeout }) => {
    // Un reintento: el deadline del agente no deja margen para más.
    client ??= new Anthropic({ apiKey: await apiKey(), maxRetries: 1 });
    return client.beta.messages.create(params, { timeout });
  };
}
