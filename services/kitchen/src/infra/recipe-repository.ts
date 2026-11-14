import type { Ingredient } from "@alegra-free-lunch/shared";
import type { Pool, PoolClient } from "pg";
import type { Recipe } from "../domain/recipe";

interface RecipeRow {
  id: string;
  name: string;
  ingredients: { ingredient: Ingredient; quantity: number }[];
}

/** Catálogo completo con sus ingredientes en orden alfabético (son 6 recetas). */
export async function listRecipes(db: Pool | PoolClient): Promise<Recipe[]> {
  const { rows } = await db.query<RecipeRow>(
    `SELECT r.id, r.name,
            json_agg(json_build_object('ingredient', i.ingredient, 'quantity', i.quantity)
                     ORDER BY i.ingredient) AS ingredients
       FROM kitchen.recipes r
       JOIN kitchen.recipe_ingredients i ON i.recipe_id = r.id
      GROUP BY r.id, r.name
      ORDER BY r.id`,
  );
  return rows.map(({ id, name, ingredients }) => ({ id, name, ingredients }));
}

/** Registra la receta asignada a una orden; una orden recibe receta una sola vez (PK). */
export async function insertAssignment(
  client: PoolClient,
  orderId: string,
  recipeId: string,
): Promise<void> {
  await client.query(`INSERT INTO kitchen.assignments (order_id, recipe_id) VALUES ($1, $2)`, [
    orderId,
    recipeId,
  ]);
}

export async function hasAssignment(client: PoolClient, orderId: string): Promise<boolean> {
  const { rows } = await client.query(`SELECT 1 FROM kitchen.assignments WHERE order_id = $1`, [
    orderId,
  ]);
  return rows.length > 0;
}
