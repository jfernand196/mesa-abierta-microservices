/** Estados en el orden en que avanza una orden (PLANNING §3.4): la proyección nunca retrocede. */
export const ORDER_STATUSES = [
  "PENDING",
  "WAITING_INGREDIENTS",
  "BUYING",
  "PREPARING",
  "DELIVERED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface Order {
  id: string;
  batchId: string;
  status: OrderStatus;
  recipeId: string | null;
  createdAt: string;
  updatedAt: string;
  deliveredAt: string | null;
}

export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 100;

/** Valida el query param `limit` de `GET /orders`; `null` si no es un entero entre 1 y 100. */
export function parseListLimit(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_LIST_LIMIT;
  if (!/^\d+$/.test(raw)) return null;
  const limit = Number(raw);
  return limit >= 1 && limit <= MAX_LIST_LIMIT ? limit : null;
}
