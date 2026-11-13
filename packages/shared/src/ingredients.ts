/** Ingredientes de la lista oficial del reto (PLANNING §2); son los que vende la plaza. */
export const INGREDIENTS = [
  "tomato",
  "lemon",
  "potato",
  "rice",
  "ketchup",
  "lettuce",
  "onion",
  "cheese",
  "meat",
  "chicken",
] as const;

export type Ingredient = (typeof INGREDIENTS)[number];

export interface IngredientQuantity {
  ingredient: Ingredient;
  quantity: number;
}

/** Valida un valor que llega de fuera (mensaje de SQS, respuesta de la plaza). */
export function isIngredient(value: unknown): value is Ingredient {
  return typeof value === "string" && (INGREDIENTS as readonly string[]).includes(value);
}
