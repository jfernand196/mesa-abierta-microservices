import { ORDER_STATUSES, type OrderStatus, type OrdersSummary } from "@alegra-free-lunch/shared";

export type { OrdersSummary };

/** Rango máximo de `GET /dashboard/orders/summary`: un mes basta para las preguntas del gerente. */
export const MAX_SUMMARY_DAYS = 31;
const DAY_MS = 86_400_000;
/** Colombia no tiene horario de verano: la medianoche del gerente es siempre UTC−5. */
const BOGOTA_OFFSET_MS = 5 * 3_600_000;

export interface SummaryRange {
  from: Date;
  to: Date;
}

/** Lo que devuelve la consulta, antes de completar los estados sin órdenes. */
export interface SummaryRow {
  byStatus: Partial<Record<OrderStatus, number>>;
  byRecipe: { recipeId: string; count: number }[];
  avgDeliverySeconds: number | null;
}

/** Medianoche de hoy en Bogotá, como instante UTC. */
export function startOfBogotaDay(now: Date): Date {
  const local = now.getTime() - BOGOTA_OFFSET_MS;
  return new Date(local - (local % DAY_MS) + BOGOTA_OFFSET_MS);
}

const parseInstant = (raw: string) => {
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : new Date(ms);
};

/**
 * Valida `from` y `to` (ISO 8601). Sin ellos, el día de hoy en Bogotá hasta ahora. Devuelve el
 * mensaje de error en español si el rango no es válido.
 */
export function parseSummaryRange(
  query: { from?: string; to?: string },
  now: Date,
): SummaryRange | { error: string; field: "from" | "to" } {
  const from = query.from === undefined ? startOfBogotaDay(now) : parseInstant(query.from);
  if (!from) return { error: "from debe ser una fecha ISO 8601", field: "from" };
  const to = query.to === undefined ? now : parseInstant(query.to);
  if (!to) return { error: "to debe ser una fecha ISO 8601", field: "to" };
  if (to <= from) return { error: "to debe ser posterior a from", field: "to" };
  if (to.getTime() - from.getTime() > MAX_SUMMARY_DAYS * DAY_MS) {
    return { error: `El rango no puede pasar de ${MAX_SUMMARY_DAYS} días`, field: "to" };
  }
  return { from, to };
}

export function buildOrdersSummary(range: SummaryRange, row: SummaryRow): OrdersSummary {
  const byStatus = Object.fromEntries(
    ORDER_STATUSES.map((status) => [status, row.byStatus[status] ?? 0]),
  ) as Record<OrderStatus, number>;
  return {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    total: ORDER_STATUSES.reduce((sum, status) => sum + byStatus[status], 0),
    byStatus,
    byRecipe: row.byRecipe,
    avgDeliverySeconds: row.avgDeliverySeconds,
  };
}
