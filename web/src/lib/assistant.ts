import {
  AI_LIMITS,
  type AiTurn,
  type AnswerTable,
  type OrderDraft,
} from "@alegra-free-lunch/shared/api";
import type { Column } from "./table";

/** Preguntas del estado vacío del chat (PLANNING §7.2). */
export const SUGGESTIONS = [
  "¿Qué ingredientes están agotados?",
  "¿Qué compras fallaron hoy?",
  "¿Cuántos platos se entregaron hoy?",
  "Pide 2 platos",
];

/** A partir de este tiempo de espera el texto pasa de "consultando" a "preparando". */
export const THINKING_SLOW_MS = 3000;

/** Texto mientras el asistente responde: general, sin nombrar herramientas; cambia solo en el navegador. */
export const thinkingText = (elapsedMs: number): string =>
  elapsedMs < THINKING_SLOW_MS
    ? "Consultando los datos del restaurante..."
    : "Preparando la respuesta...";

const sameQuestion = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Sugerencias que el gerente aún no ha preguntado en esta conversación. */
export function remainingSuggestions(messages: readonly ChatMessage[]): string[] {
  const asked = messages.filter((m) => m.role === "user");
  return SUGGESTIONS.filter((s) => !asked.some((m) => sameQuestion(m.text, s)));
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  table?: AnswerTable | null;
  draft?: OrderDraft | null;
  /** El borrador ya se confirmó desde este mensaje: el botón queda deshabilitado. */
  confirmed?: boolean;
}

/**
 * Turnos previos que se reenvían como contexto: los últimos que permite la API y cada uno
 * recortado a su largo máximo (las tablas no viajan, solo el texto).
 */
export function historyOf(messages: readonly ChatMessage[]): AiTurn[] {
  return messages.slice(-AI_LIMITS.historyMaxTurns).map(({ role, text }) => ({
    role,
    text: text.slice(0, AI_LIMITS.historyTurnMaxLength),
  }));
}

/** Columnas de una tabla del asistente para reutilizar el CSV de los historiales. */
export function tableColumns(table: AnswerTable): Column<string[]>[] {
  return table.columns.map((header, index) => ({
    key: String(index),
    header,
    value: (row) => row[index] ?? "",
  }));
}

/** Nombre del archivo CSV a partir del título de la tabla, sin tildes ni espacios. */
export function csvFilename(title: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "tabla"}.csv`;
}

export const isExpired = (draft: OrderDraft, now: Date) =>
  Date.parse(draft.expiresAt) <= now.getTime();
