import type { Ingredient } from "@alegra-free-lunch/shared";

/** Un intento de compra de `market.purchases`, para `GET /purchases`. */
export interface Purchase {
  id: number;
  orderId: string;
  ingredient: Ingredient;
  requested: number;
  quantitySold: number;
  attempt: number;
  createdAt: string;
}

export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 100;

/** Valida el query param `limit` de `GET /purchases`; `null` si no es un entero entre 1 y 100. */
export function parseListLimit(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_LIST_LIMIT;
  if (!/^\d+$/.test(raw)) return null;
  const limit = Number(raw);
  return limit >= 1 && limit <= MAX_LIST_LIMIT ? limit : null;
}
