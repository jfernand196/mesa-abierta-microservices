import type { DomainEvent, IngredientQuantity, StockLevel } from "@alegra-free-lunch/shared";

/**
 * Estados en el orden en que avanza una orden (PLANNING §3.4): la proyección nunca retrocede.
 * Mismo orden que `orders-service`: GET /dashboard y GET /orders deben coincidir.
 */
export const ORDER_STATUSES = [
  "PENDING",
  "WAITING_INGREDIENTS",
  "BUYING",
  "PREPARING",
  "DELIVERED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Cambio de una orden; el repositorio lo aplica solo hacia adelante. */
export interface OrderChange {
  orderId: string;
  status: OrderStatus;
  /** `occurredAt` del evento: fija `created_at` (el menor) y `updated_at` (el mayor). */
  occurredAt: string;
  batchId?: string;
  recipeId?: string;
  deliveredAt?: string;
}

export interface PurchaseRecord extends IngredientQuantity {
  orderId: string;
  purchasedAt: string;
}

/** Lo que un evento cambia en la vista del dashboard (ADR-10). */
export interface Projection {
  order?: OrderChange;
  /** Stock de bodega (§4.4): se aplica solo si su `stockVersion` es mayor que el guardado. */
  stock?: StockLevel[];
  purchases?: PurchaseRecord[];
}

function orderChange(
  event: DomainEvent,
  status: OrderStatus,
  extra: Partial<OrderChange> = {},
): OrderChange {
  return { orderId: event.payload.orderId, status, occurredAt: event.occurredAt, ...extra };
}

/**
 * Proyección de los eventos de §3.2. Los estados siguen las mismas reglas que `orders-service`:
 * `order.recipe_assigned` deja la orden esperando ingredientes e `ingredients.missing` significa
 * que la plaza está comprando. `ingredients.reserved` no cambia el estado (le sigue
 * `order.preparing`), solo el stock. `null` si el evento no le interesa al dashboard.
 */
export function projectEvent(event: DomainEvent): Projection | null {
  switch (event.type) {
    case "order.created":
      return { order: orderChange(event, "PENDING", { batchId: event.payload.batchId }) };
    case "order.recipe_assigned":
      return {
        order: orderChange(event, "WAITING_INGREDIENTS", { recipeId: event.payload.recipeId }),
      };
    case "ingredients.missing":
      return { order: orderChange(event, "BUYING"), stock: event.payload.stock };
    case "ingredients.reserved":
      return { stock: event.payload.stock };
    case "ingredients.purchased":
      return {
        purchases: event.payload.purchased.map(({ ingredient, quantity }) => ({
          orderId: event.payload.orderId,
          ingredient,
          quantity,
          purchasedAt: event.occurredAt,
        })),
      };
    case "order.preparing":
      return { order: orderChange(event, "PREPARING") };
    case "order.delivered":
      return { order: orderChange(event, "DELIVERED", { deliveredAt: event.occurredAt }) };
    default:
      return null;
  }
}
