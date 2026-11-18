import { createLogger } from "@alegra-free-lunch/shared";
import { describe, expect, it, vi } from "vitest";
import { createAgent, MAX_AGENT_STEPS } from "../src/domain/agent";
import type { LlmClient, LlmTurn, ToolOutcome } from "../src/domain/llm";
import type { ToolPorts } from "../src/domain/tools";

const CONVERSATION_ID = "00000000-0000-4000-8000-000000000001";
const request = { conversationId: CONVERSATION_ID, question: "¿Qué está agotado?", history: [] };

const toolCall = (name: string, input: Record<string, unknown> = {}): LlmTurn => ({
  kind: "tool_calls",
  calls: [{ id: "c1", name, input }],
  model: "fake-model",
});
const final = (body: object): LlmTurn => ({
  kind: "final",
  text: JSON.stringify(body),
  model: "fake-model",
});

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

/** Proveedor falso: devuelve los pasos en orden y guarda los resultados de las tools. */
function setup(turns: LlmTurn[]) {
  const lines: Record<string, unknown>[] = [];
  const results: ToolOutcome[][] = [];
  const next = vi.fn(() => Promise.resolve(turns.shift() ?? toolCall("get_recipes")));
  const llm: LlmClient = {
    name: "fake",
    start: () => ({ next, addToolResults: (r) => results.push(r) }),
  };
  const ask = createAgent({
    llm,
    ports,
    logger: createLogger({}, (line) => lines.push(JSON.parse(line) as Record<string, unknown>)),
    clock: () => Date.parse("2026-11-15T20:00:00Z"),
  });
  return { ask, next, lines, results };
}

describe("agente con tool use, sin depender del proveedor", () => {
  it("ejecuta la tool, responde { text, table } y deja en el log la tool call y el modelo", async () => {
    const answer = {
      text: "El tomate está agotado.",
      table: { title: "Agotados", columns: ["Ingrediente", "Stock"], rows: [["Tomate", "0"]] },
    };
    const { ask, lines, results } = setup([toolCall("get_inventory"), final(answer)]);

    const result = await ask(request);

    expect(result).toEqual({ ...answer, draft: null });
    expect(results[0]?.[0]).toMatchObject({ isError: false });
    expect(results[0]?.[0]?.content).toContain("tomato");
    expect(lines.filter((l) => l.msg === "agent step")).toEqual([
      expect.objectContaining({ step: 1, durationMs: 0 }),
      expect.objectContaining({ step: 2, durationMs: 0 }),
    ]);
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
    expect(lines).toContainEqual(
      expect.objectContaining({ msg: "agent answered", model: "fake-model" }),
    );
  });

  it("propose_order solo devuelve un borrador para confirmar", async () => {
    const { ask } = setup([
      toolCall("propose_order", { dishes: 2 }),
      final({ text: "Confirma 2 platos.", table: null }),
    ]);

    const result = await ask({ ...request, question: "Pide 2 platos" });

    expect(result.draft).toEqual({ id: "d-1", dishes: 2, expiresAt: "2026-11-15T20:15:00.000Z" });
  });

  it("corta en el límite de pasos aunque el modelo siga pidiendo tools", async () => {
    const { ask, next } = setup([]);

    const result = await ask(request);

    expect(next).toHaveBeenCalledTimes(MAX_AGENT_STEPS);
    expect(result.text).toContain("No alcancé");
  });
});
