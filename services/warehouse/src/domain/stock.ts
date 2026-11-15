import type { Ingredient, IngredientQuantity, StockLevel } from "@alegra-free-lunch/shared";

/** Fila de `warehouse.inventory` de un ingrediente. */
export interface StockRow {
  ingredient: Ingredient;
  quantity: number;
  version: number;
}

export type ReservationPlan =
  | { kind: "reserved"; reserved: IngredientQuantity[] }
  | { kind: "missing"; missing: IngredientQuantity[] };

/**
 * Suma las cantidades repetidas de un ingrediente y ordena alfabéticamente: es el orden en
 * que se bloquean las filas del inventario, igual en todas las transacciones, para que dos
 * reservas simultáneas no se bloqueen en cruz (PLANNING §5).
 */
export function normalizeQuantities(items: readonly IngredientQuantity[]): IngredientQuantity[] {
  const totals = new Map<Ingredient, number>();
  for (const { ingredient, quantity } of items) {
    totals.set(ingredient, (totals.get(ingredient) ?? 0) + quantity);
  }
  return [...totals]
    .map(([ingredient, quantity]) => ({ ingredient, quantity }))
    .sort((a, b) => a.ingredient.localeCompare(b.ingredient));
}

/**
 * Todo o nada (PLANNING §4.1): si alcanza para todos los ingredientes se reserva la receta
 * completa; si no, se reporta lo que falta de cada uno y no se descuenta nada.
 */
export function planReservation(
  requested: readonly IngredientQuantity[],
  stock: readonly StockRow[],
): ReservationPlan {
  const available = new Map(stock.map((row) => [row.ingredient, row.quantity]));
  const needed = normalizeQuantities(requested);
  const missing = needed
    .map(({ ingredient, quantity }) => ({
      ingredient,
      quantity: quantity - (available.get(ingredient) ?? 0),
    }))
    .filter((item) => item.quantity > 0);
  return missing.length > 0 ? { kind: "missing", missing } : { kind: "reserved", reserved: needed };
}

/** Stock de los eventos de bodega (§4.4): `version` es el `stockVersion`. */
export function toStockLevels(stock: readonly StockRow[]): StockLevel[] {
  return [...stock]
    .sort((a, b) => a.ingredient.localeCompare(b.ingredient))
    .map(({ ingredient, quantity, version }) => ({
      ingredient,
      stockAfter: quantity,
      stockVersion: version,
    }));
}
