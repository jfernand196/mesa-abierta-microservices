import { createEvent, type DomainEvent, type EventContext } from "@alegra-free-lunch/shared";
import type { Recipe } from "./recipe";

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
    createEvent("order.recipe_assigned", { orderId, recipeId: recipe.id }, context),
    createEvent(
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
    createEvent("order.preparing", { orderId }, context),
    createEvent("order.delivered", { orderId }, context),
  ];
}
