import { AI_LIMITS, type AiTurn, type AskRequest } from "@alegra-free-lunch/shared";

export type ValidAskRequest = Required<AskRequest>;

export interface InvalidRequest {
  error: string;
  field: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isValidTurn = (turn: unknown): turn is AiTurn =>
  isRecord(turn) &&
  (turn.role === "user" || turn.role === "assistant") &&
  typeof turn.text === "string" &&
  turn.text.trim() !== "" &&
  turn.text.length <= AI_LIMITS.historyTurnMaxLength;

function parseHistory(raw: unknown): AiTurn[] | InvalidRequest {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > AI_LIMITS.historyMaxTurns) {
    return {
      error: `history debe ser una lista de máximo ${AI_LIMITS.historyMaxTurns} turnos`,
      field: "history",
    };
  }
  const turns: AiTurn[] = [];
  for (const turn of raw) {
    if (!isValidTurn(turn)) {
      return {
        error: `Cada turno de history necesita role (user o assistant) y text de 1 a ${AI_LIMITS.historyTurnMaxLength} caracteres`,
        field: "history",
      };
    }
    turns.push({ role: turn.role, text: turn.text });
  }
  return turns;
}

/** Valida el cuerpo de `POST /ai/ask` (entrada externa: CLAUDE.md). */
export function parseAskRequest(body: string | undefined): ValidAskRequest | InvalidRequest {
  let raw: unknown;
  try {
    raw = JSON.parse(body ?? "");
  } catch {
    return { error: "El cuerpo debe ser JSON", field: "body" };
  }
  if (!isRecord(raw)) return { error: "El cuerpo debe ser un objeto JSON", field: "body" };

  if (!isUuid(raw.conversationId)) {
    return { error: "conversationId debe ser un UUID", field: "conversationId" };
  }
  const question = typeof raw.question === "string" ? raw.question.trim() : "";
  if (question === "" || question.length > AI_LIMITS.questionMaxLength) {
    return {
      error: `La pregunta debe tener entre 1 y ${AI_LIMITS.questionMaxLength} caracteres`,
      field: "question",
    };
  }
  const history = parseHistory(raw.history);
  if ("error" in history) return history;

  return { conversationId: raw.conversationId, question, history };
}
