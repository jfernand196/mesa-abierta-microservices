import type { Ingredient, IngredientQuantity } from "@alegra-free-lunch/shared";
import type { Pool, PoolClient } from "pg";
import type { StockRow } from "../domain/stock";

/** Bodega única: el enunciado no tiene varias, la columna queda para el futuro (§4.3). */
export const WAREHOUSE_ID = "main";

export interface InventoryItem extends StockRow {
  updatedAt: string;
}

interface InventoryRow {
  ingredient: Ingredient;
  quantity: number;
  version: number;
  updated_at: Date;
}

export async function listInventory(pool: Pool): Promise<InventoryItem[]> {
  const { rows } = await pool.query<InventoryRow>(
    `SELECT ingredient, quantity, version, updated_at
       FROM warehouse.inventory
      WHERE warehouse_id = $1
      ORDER BY ingredient`,
    [WAREHOUSE_ID],
  );
  return rows.map(({ ingredient, quantity, version, updated_at }) => ({
    ingredient,
    quantity,
    version,
    updatedAt: updated_at.toISOString(),
  }));
}

/**
 * Bloquea las filas de los ingredientes en orden alfabético (`FOR UPDATE`) y devuelve su stock.
 * Toda transacción que cambia el inventario bloquea primero con esta función, siempre en el
 * mismo orden: así dos platos simultáneos se esperan en vez de bloquearse en cruz (§5).
 */
export async function lockStock(
  client: PoolClient,
  ingredients: readonly Ingredient[],
): Promise<StockRow[]> {
  const { rows } = await client.query<StockRow>(
    `SELECT ingredient, quantity, version
       FROM warehouse.inventory
      WHERE warehouse_id = $1 AND ingredient = ANY($2::text[])
      ORDER BY ingredient
        FOR UPDATE`,
    [WAREHOUSE_ID, [...new Set(ingredients)]],
  );
  if (rows.length !== new Set(ingredients).size) {
    throw new Error(`Ingredientes sin fila en el inventario: ${ingredients.join(", ")}`);
  }
  return rows;
}

export type MovementType = "PURCHASE" | "CONSUMPTION";

/**
 * Suma (compra) o descuenta (consumo) en filas ya bloqueadas con `lockStock`, incrementa la
 * versión en el mismo UPDATE y registra un movimiento por ingrediente. El consumo exige
 * `quantity >= n`: si otra transacción se adelantó, falla en vez de dejar stock negativo, y el
 * `CHECK (quantity >= 0)` es la última red. Devuelve el stock resultante.
 */
export async function moveStock(
  client: PoolClient,
  type: MovementType,
  orderId: string,
  items: readonly IngredientQuantity[],
): Promise<StockRow[]> {
  const sign = type === "PURCHASE" ? 1 : -1;
  const { rows } = await client.query<StockRow>(
    `UPDATE warehouse.inventory i
        SET quantity = i.quantity + $2::int * m.quantity,
            version = i.version + 1,
            updated_at = now()
       FROM unnest($3::text[], $4::int[]) AS m (ingredient, quantity)
      WHERE i.warehouse_id = $1 AND i.ingredient = m.ingredient
        AND i.quantity + $2::int * m.quantity >= 0
      RETURNING i.ingredient, i.quantity, i.version`,
    [WAREHOUSE_ID, sign, items.map((i) => i.ingredient), items.map((i) => i.quantity)],
  );
  if (rows.length !== items.length) {
    throw new Error(`No se pudo aplicar ${type} de la orden ${orderId}: stock insuficiente`);
  }
  await client.query(
    `INSERT INTO warehouse.movements (warehouse_id, ingredient, type, quantity, order_id)
     SELECT $1, ingredient, $2, quantity, $3
       FROM unnest($4::text[], $5::int[]) AS m (ingredient, quantity)`,
    [WAREHOUSE_ID, type, orderId, items.map((i) => i.ingredient), items.map((i) => i.quantity)],
  );
  return rows;
}
