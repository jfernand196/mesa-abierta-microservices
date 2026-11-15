/** Hasta este stock un ingrediente se marca "poco stock": una receta suele pedir 1 o 2. */
export const LOW_STOCK_MAX = 2;

export type StockLevel = "ok" | "low" | "out";

export function stockLevel(quantity: number): StockLevel {
  if (quantity <= 0) return "out";
  return quantity <= LOW_STOCK_MAX ? "low" : "ok";
}
