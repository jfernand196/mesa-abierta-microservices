import type { DomainEvent } from "@alegra-free-lunch/shared";
import type { OrderStatus } from "./order";

/** Cambio que un evento le pide a una orden; el repositorio lo aplica solo hacia adelante. */
export interface OrderTransition {
  orderId: string;
  status: OrderStatus;
  recipeId?: string;
  deliveredAt?: string;
}

/**
 * Proyección de estados (PLANNING §3.2 y §3.4). Cocina asigna la receta y en el mismo paso le
 * pide los ingredientes a bodega, así que `order.recipe_assigned` deja la orden esperándolos;
 * `ingredients.missing` significa que la plaza está comprando. `null` si el evento no es de
 * orders (el filtro de la suscripción no debería dejarlo pasar).
 */
export function orderTransition(event: DomainEvent): OrderTransition | null {
  switch (event.type) {
    case "order.recipe_assigned":
      return {
        orderId: event.payload.orderId,
        status: "WAITING_INGREDIENTS",
        recipeId: event.payload.recipeId,
      };
    case "ingredients.missing":
      return { orderId: event.payload.orderId, status: "BUYING" };
    case "order.preparing":
      return { orderId: event.payload.orderId, status: "PREPARING" };
    case "order.delivered":
      return { orderId: event.payload.orderId, status: "DELIVERED", deliveredAt: event.occurredAt };
    default:
      return null;
  }
}
