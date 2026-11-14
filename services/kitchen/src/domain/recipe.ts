import type { IngredientQuantity } from "@alegra-free-lunch/shared";

/** Receta del catálogo (PLANNING §2); el catálogo vive en `kitchen.recipes`. */
export interface Recipe {
  id: string;
  name: string;
  ingredients: IngredientQuantity[];
}

/** Receta al azar, con la misma probabilidad para todas. `random` devuelve [0, 1). */
export function pickRecipe(recipes: readonly Recipe[], random: () => number): Recipe {
  if (recipes.length === 0) throw new Error("El catálogo de recetas está vacío");
  const index = Math.min(Math.floor(random() * recipes.length), recipes.length - 1);
  return recipes[index] as Recipe;
}
