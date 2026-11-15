import { AI_LIMITS } from "@alegra-free-lunch/shared/api";
import { describe, expect, it } from "vitest";
import { csvFilename, historyOf, tableColumns, type ChatMessage } from "../src/lib/assistant";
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
});
