import type { StockLevel } from "@alegra-free-lunch/shared";
import type { PoolClient } from "pg";
import {
  ORDER_STATUSES,
  type OrderChange,
  type Projection,
  type PurchaseRecord,
} from "../domain/projection";

/**
 * Crea la orden con el primer evento que llegue o la avanza solo hacia adelante: el estado cambia
 * si el nuevo va después en `ORDER_STATUSES`, y `batch_id`, `recipe_id` y `delivered_at` solo se
 * llenan si están vacíos. Así un evento atrasado (SQS estándar no garantiza orden) no pisa uno
 * más nuevo, y un evento que llega antes que `order.created` no se pierde.
 */
export async function upsertOrder(
  client: PoolClient,
  { orderId, status, occurredAt, batchId, recipeId, deliveredAt }: OrderChange,
): Promise<void> {
  await client.query(
    `INSERT INTO dashboard.orders AS o
            (order_id, batch_id, status, recipe_id, created_at, updated_at, delivered_at)
     VALUES ($1, $2, $3, $4, $5, $5, $6)
     ON CONFLICT (order_id) DO UPDATE
        SET status = CASE
                       WHEN array_position($7::text[], o.status)
                            < array_position($7::text[], EXCLUDED.status)
                       THEN EXCLUDED.status ELSE o.status
                     END,
            batch_id = COALESCE(o.batch_id, EXCLUDED.batch_id),
            recipe_id = COALESCE(o.recipe_id, EXCLUDED.recipe_id),
            delivered_at = COALESCE(o.delivered_at, EXCLUDED.delivered_at),
            created_at = LEAST(o.created_at, EXCLUDED.created_at),
            updated_at = GREATEST(o.updated_at, EXCLUDED.updated_at)`,
    [
      orderId,
      batchId ?? null,
      status,
      recipeId ?? null,
      occurredAt,
      deliveredAt ?? null,
      ORDER_STATUSES,
    ],
  );
}

/** Aplica cada `stockAfter` solo si su `stockVersion` es mayor que la guardada (§4.4). */
export async function applyStock(client: PoolClient, stock: readonly StockLevel[]): Promise<void> {
  await client.query(
    `UPDATE dashboard.inventory i
        SET quantity = s.quantity, stock_version = s.version, updated_at = now()
       FROM unnest($1::text[], $2::int[], $3::int[]) AS s (ingredient, quantity, version)
      WHERE i.ingredient = s.ingredient AND i.stock_version < s.version`,
    [
      stock.map((s) => s.ingredient),
      stock.map((s) => s.stockAfter),
      stock.map((s) => s.stockVersion),
    ],
  );
}

export async function insertPurchases(
  client: PoolClient,
  purchases: readonly PurchaseRecord[],
): Promise<void> {
  await client.query(
    `INSERT INTO dashboard.purchases (order_id, ingredient, quantity, purchased_at)
     SELECT * FROM unnest($1::uuid[], $2::text[], $3::int[], $4::timestamptz[])`,
    [
      purchases.map((p) => p.orderId),
      purchases.map((p) => p.ingredient),
      purchases.map((p) => p.quantity),
      purchases.map((p) => p.purchasedAt),
    ],
  );
}

/** Aplica todo lo que cambia un evento, en la transacción de `processOnce`. */
export async function applyProjection(
  client: PoolClient,
  { order, stock, purchases }: Projection,
): Promise<void> {
  if (order) await upsertOrder(client, order);
  if (stock?.length) await applyStock(client, stock);
  if (purchases?.length) await insertPurchases(client, purchases);
}
