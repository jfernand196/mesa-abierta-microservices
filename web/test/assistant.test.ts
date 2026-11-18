import { AI_LIMITS } from "@alegra-free-lunch/shared/api";
import { describe, expect, it } from "vitest";
import {
  csvFilename,
  historyOf,
  remainingSuggestions,
  SUGGESTIONS,
  THINKING_SLOW_MS,
  thinkingText,
  tableColumns,
  type ChatMessage,
} from "../src/lib/assistant";
import { toCsv } from "../src/lib/csv";

describe("asistente", () => {
  it("exporta la tabla de una respuesta con el mismo CSV de los historiales", () => {
    const table = {
      title: "Último pedido: compras fallidas",
      columns: ["Ingrediente", "Stock"],
      rows: [["Tomate", "0"]],
    };

    expect(toCsv(table.rows, tableColumns(table))).toBe("Ingrediente,Stock\r\nTomate,0");
    expect(csvFilename(table.title)).toBe("ultimo-pedido-compras-fallidas.csv");
  });

  it("reenvía las últimas 10 preguntas con sus respuestas, empezando por una pregunta", () => {
    const messages: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      role: i % 2 === 0 ? "user" : "assistant",
      text: `mensaje ${i}`,
    }));

    const history = historyOf(messages);

    expect(history).toHaveLength(20);
    expect(history[0]).toEqual({ role: "user", text: "mensaje 10" });
    expect(history.at(-1)).toEqual({ role: "assistant", text: "mensaje 29" });
  });

  it("reenvía solo los últimos turnos permitidos, recortados al largo máximo", () => {
    const messages: ChatMessage[] = Array.from(
      { length: AI_LIMITS.historyMaxTurns + 3 },
      (_, i) => ({
        id: String(i),
        role: i % 2 === 0 ? "user" : "assistant",
        text: "x".repeat(AI_LIMITS.historyTurnMaxLength + 10),
      }),
    );

    const history = historyOf(messages);

    expect(history).toHaveLength(AI_LIMITS.historyMaxTurns);
    expect(history.every((t) => t.text.length === AI_LIMITS.historyTurnMaxLength)).toBe(true);
  });

  it("sugiere siempre las preguntas que aún no se han hecho", () => {
    const first = SUGGESTIONS[0] as string;
    const asked: ChatMessage[] = [{ id: "1", role: "user", text: `  ${first.toUpperCase()} ` }];

    expect(remainingSuggestions([])).toEqual(SUGGESTIONS);
    expect(remainingSuggestions(asked)).toEqual(SUGGESTIONS.slice(1));
  });

  it("el texto de espera cambia a los 3 s, sin nombrar herramientas", () => {
    expect(thinkingText(0)).toBe("Consultando los datos del restaurante...");
    expect(thinkingText(THINKING_SLOW_MS - 1)).toBe("Consultando los datos del restaurante...");
    expect(thinkingText(THINKING_SLOW_MS)).toBe("Preparando la respuesta...");
  });
});
