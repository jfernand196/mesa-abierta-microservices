import type { Ingredient } from "@alegra-free-lunch/shared";
import type { Pool } from "pg";
import type { PurchaseAttempt } from "../domain/purchase";
import type { Purchase } from "../domain/purchase-list";

/**
 * Registra un intento en su propia transacción corta (una sentencia con autocommit), sin
 * `processOnce` ni eventos: es el historial de compras, incluidas las fallidas (ADR-11).
 */
export async function recordAttempt(
  pool: Pool,
  orderId: string,
  { ingredient, requested, quantitySold, attempt }: PurchaseAttempt,
): Promise<void> {
  await pool.query(
    `INSERT INTO market.purchases (order_id, ingredient, requested, quantity_sold, attempt)
     VALUES ($1, $2, $3, $4, $5)`,
    [orderId, ingredient, requested, quantitySold, attempt],
  );
}

/** Antes de comprar: una reentrega ya procesada no vuelve a comprar (ADR-11). */
export async function isProcessed(pool: Pool, eventId: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM market.processed_messages WHERE message_id = $1`,
    [eventId],
  );
  return rows.length > 0;
}

interface PurchaseRow {
  id: string;
  order_id: string;
  ingredient: Ingredient;
  requested: number;
  quantity_sold: number;
  attempt: number;
  created_at: Date;
}

export async function listPurchases(pool: Pool, limit: number): Promise<Purchase[]> {
  const { rows } = await pool.query<PurchaseRow>(
    `SELECT id, order_id, ingredient, requested, quantity_sold, attempt, created_at
       FROM market.purchases
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    orderId: row.order_id,
    ingredient: row.ingredient,
    requested: row.requested,
    quantitySold: row.quantity_sold,
    attempt: row.attempt,
    createdAt: row.created_at.toISOString(),
  }));
}
