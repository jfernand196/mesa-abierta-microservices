import type { DomainEvent, EventPayloads, EventType } from "@alegra-free-lunch/shared";
import type { Recipe } from "./recipe";

export interface EventContext {
  newId: () => string;
  now: Date;
}

function envelope<T extends EventType>(
  type: T,
  payload: EventPayloads[T] & { orderId: string },
  { newId, now }: EventContext,
): DomainEvent {
  return {
    eventId: newId(),
    type,
    version: 1,
    occurredAt: now.toISOString(),
    correlationId: payload.orderId,
    payload,
  } as DomainEvent;
}

/**
 * Al asignar receta (PLANNING §3.3): avisa a orders y le pide a bodega los ingredientes. El
 * pedido lleva las cantidades porque bodega no lee el schema de cocina (§4.4).
 */
export function recipeAssignedEvents(
  orderId: string,
  recipe: Recipe,
  context: EventContext,
): DomainEvent[] {
  return [
    envelope("order.recipe_assigned", { orderId, recipeId: recipe.id }, context),
    envelope(
      "ingredients.requested",
      { orderId, recipeId: recipe.id, ingredients: recipe.ingredients },
      context,
    ),
  ];
}

/**
 * Con los ingredientes reservados, cocina prepara y entrega. La preparación es instantánea:
 * no hay trabajo real que simular, y las horas de cada estado son el `occurredAt`.
 */
export function preparedAndDeliveredEvents(orderId: string, context: EventContext): DomainEvent[] {
  return [
    envelope("order.preparing", { orderId }, context),
    envelope("order.delivered", { orderId }, context),
  ];
}
