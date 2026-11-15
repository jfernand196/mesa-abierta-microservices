import type { IngredientQuantity } from "@alegra-free-lunch/shared";
import type { PoolClient } from "pg";

export type RequestStatus = "WAITING" | "RESERVED";

/** Lo que cocina pidió para una orden (ADR-12): permite reintentar la reserva tras una compra. */
export interface ReservationRequest {
  orderId: string;
  recipeId: string;
  ingredients: IngredientQuantity[];
  status: RequestStatus;
}

/** Guarda la solicitud; si la orden ya tenía una (cocina pide una vez por orden), la conserva. */
export async function saveRequest(
  client: PoolClient,
  { orderId, recipeId, ingredients }: Omit<ReservationRequest, "status">,
): Promise<void> {
  await client.query(
    `INSERT INTO warehouse.reservation_requests (order_id, recipe_id, ingredients)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (order_id) DO NOTHING`,
    [orderId, recipeId, JSON.stringify(ingredients)],
  );
}

/** Solicitud de la orden bloqueada hasta el COMMIT, o `null` si bodega nunca la recibió. */
export async function findRequest(
  client: PoolClient,
  orderId: string,
): Promise<ReservationRequest | null> {
  const { rows } = await client.query<{
    recipe_id: string;
    ingredients: IngredientQuantity[];
    status: RequestStatus;
  }>(
    `SELECT recipe_id, ingredients, status
       FROM warehouse.reservation_requests
      WHERE order_id = $1
        FOR UPDATE`,
    [orderId],
  );
  const row = rows[0];
  return row
    ? { orderId, recipeId: row.recipe_id, ingredients: row.ingredients, status: row.status }
    : null;
}

export async function markRequest(
  client: PoolClient,
  orderId: string,
  status: RequestStatus,
): Promise<void> {
  await client.query(
    `UPDATE warehouse.reservation_requests SET status = $2, updated_at = now()
      WHERE order_id = $1`,
    [orderId, status],
  );
}
