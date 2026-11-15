import type { AnswerTable } from "@alegra-free-lunch/shared";

/** Filas máximas de una tabla: las tools devuelven como mucho 100 registros. */
export const MAX_TABLE_ROWS = 100;

/**
 * Formato de la respuesta final (structured outputs): `{ text, table }`, con `table` nulo cuando
 * no aporta. Todas las celdas son texto para que la UI y el CSV no tengan que adivinar tipos.
 */
export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string" },
    table: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          properties: {
            title: { type: "string" },
            columns: { type: "array", items: { type: "string" } },
            rows: { type: "array", items: { type: "array", items: { type: "string" } } },
          },
          required: ["title", "columns", "rows"],
          additionalProperties: false,
        },
      ],
    },
  },
  required: ["text", "table"],
  additionalProperties: false,
} as const;

export interface Answer {
  text: string;
  table: AnswerTable | null;
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((cell) => typeof cell === "string");

function parseTable(raw: unknown): AnswerTable | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { title, columns, rows } = raw as Record<string, unknown>;
  if (typeof title !== "string" || !isStringArray(columns) || columns.length === 0) return null;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const valid = rows.filter(
    (row): row is string[] => isStringArray(row) && row.length === columns.length,
  );
  return valid.length === 0 ? null : { title, columns, rows: valid.slice(0, MAX_TABLE_ROWS) };
}

const FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/;
const stripFence = (raw: string) => raw.trim().replace(FENCE, "$1");

/**
 * Valida la respuesta del modelo (entrada externa). Si no es el JSON esperado, se muestra el texto
 * tal cual y sin tabla, en vez de fallar: el gerente igual recibe una respuesta. Tolera el bloque
 * ```json que algunos modelos agregan aunque se les pida JSON puro.
 */
export function parseAnswer(raw: string): Answer {
  try {
    const parsed = JSON.parse(stripFence(raw)) as unknown;
    if (typeof parsed === "object" && parsed !== null) {
      const { text, table } = parsed as Record<string, unknown>;
      if (typeof text === "string" && text.trim() !== "") {
        return { text: text.trim(), table: parseTable(table) };
      }
    }
  } catch {
    // Texto libre: se devuelve abajo.
  }
  return { text: raw.trim(), table: null };
}
