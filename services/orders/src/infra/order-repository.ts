import type { Pool } from "pg";
import type { Order, OrderStatus } from "../domain/order";

interface OrderRow {
  id: string;
  batch_id: string;
  status: OrderStatus;
  recipe_id: string | null;
  created_at: Date;
  updated_at: Date;
  delivered_at: Date | null;
}

export async function listRecentOrders(pool: Pool, limit: number): Promise<Order[]> {
  const { rows } = await pool.query<OrderRow>(
    `SELECT id, batch_id, status, recipe_id, created_at, updated_at, delivered_at
       FROM orders.orders
      ORDER BY created_at DESC
      LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    batchId: row.batch_id,
    status: row.status,
    recipeId: row.recipe_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    deliveredAt: row.delivered_at?.toISOString() ?? null,
  }));
}
