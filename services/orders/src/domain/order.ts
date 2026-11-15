// Estados y forma de la orden: contrato de la API en shared (PLANNING §3.4).
export { ORDER_STATUSES, type Order, type OrderStatus } from "@alegra-free-lunch/shared";

export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 100;

/** Valida el query param `limit` de `GET /orders`; `null` si no es un entero entre 1 y 100. */
export function parseListLimit(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_LIST_LIMIT;
  if (!/^\d+$/.test(raw)) return null;
  const limit = Number(raw);
  return limit >= 1 && limit <= MAX_LIST_LIMIT ? limit : null;
}
