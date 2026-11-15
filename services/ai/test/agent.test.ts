import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { createLogger } from "@alegra-free-lunch/shared";
import { describe, expect, it, vi } from "vitest";
import { createAgent, MAX_AGENT_STEPS, type CreateMessage } from "../src/domain/agent";
import type { ToolPorts } from "../src/domain/tools";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const request = { conversationId: CONVERSATION_ID, question: "¿Qué está agotado?", history: [] };

function message(stop_reason: BetaMessage["stop_reason"], content: unknown[]): BetaMessage {
  return { stop_reason, content, usage: {} } as unknown as BetaMessage;
}

const toolUse = (name: string, input: object) =>
  message("tool_use", [{ type: "tool_use", id: "tu_1", name, input }]);

const ports: ToolPorts = {
  inventory: () =>
    Promise.resolve([
      { ingredient: "tomato", quantity: 0, stockVersion: 3, updatedAt: "" },
      { ingredient: "rice", quantity: 4, stockVersion: 1, updatedAt: "" },
    ]),
  ordersSummary: () => Promise.reject(new Error("no se usa")),
  purchases: () => Promise.resolve([]),
  recipes: () => Promise.resolve([]),
  createDraft: (dishes) =>
    Promise.resolve({ id: "d-1", dishes, expiresAt: "2026-11-15T20:15:00.000Z" }),
};

function setup(responses: BetaMessage[]) {
  const lines: Record<string, unknown>[] = [];
  const createMessage = vi.fn<CreateMessage>();
  for (const response of responses) createMessage.mockResolvedValueOnce(response);
  const ask = createAgent({
    createMessage,
    ports,
    logger: createLogger({}, (line) => lines.push(JSON.parse(line) as Record<string, unknown>)),
    clock: () => Date.parse("2026-11-15T20:00:00Z"),
  });
  return { ask, createMessage, lines };
}

describe("agente con tool use", () => {
  it("ejecuta la tool, responde { text, table } con los datos y deja la tool call en el log", async () => {
    const answer = {
      text: "El tomate está agotado.",
      table: { title: "Agotados", columns: ["Ingrediente", "Stock"], rows: [["Tomate", "0"]] },
    };
    const { ask, createMessage, lines } = setup([
      toolUse("get_inventory", {}),
      message("end_turn", [{ type: "text", text: JSON.stringify(answer) }]),
    ]);

    const result = await ask(request);

    expect(result).toEqual({ ...answer, draft: null });
    const toolResult = JSON.stringify(createMessage.mock.calls[1]?.[0].messages.at(-1));
    expect(toolResult).toContain("tomato");
    expect(lines).toContainEqual(
      expect.objectContaining({
        msg: "tool call",
        tool: "get_inventory",
        input: {},
        conversationId: CONVERSATION_ID,
        durationMs: 0,
        ok: true,
      }),
    );
  });

  it("propose_order solo devuelve un borrador para confirmar", async () => {
    const { ask } = setup([
      toolUse("propose_order", { dishes: 2 }),
      message("end_turn", [
        { type: "text", text: JSON.stringify({ text: "Confirma 2 platos.", table: null }) },
      ]),
    ]);

    const result = await ask({ ...request, question: "Pide 2 platos" });

    expect(result.draft).toEqual({ id: "d-1", dishes: 2, expiresAt: "2026-11-15T20:15:00.000Z" });
  });

  it("corta en el límite de pasos aunque el modelo siga pidiendo tools", async () => {
    const { ask, createMessage } = setup(
      Array.from({ length: MAX_AGENT_STEPS + 2 }, () => toolUse("get_recipes", {})),
    );

    const result = await ask(request);

    expect(createMessage).toHaveBeenCalledTimes(MAX_AGENT_STEPS);
    expect(result.text).toContain("No alcancé");
  });
});
