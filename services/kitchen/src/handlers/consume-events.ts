import { randomUUID } from "node:crypto";
import { logger } from "@alegra-free-lunch/shared";
import { createSqsConsumer, readRuntime, type EventHandler } from "@alegra-free-lunch/shared/aws";
import type { PoolClient } from "pg";
import { preparedAndDeliveredEvents, recipeAssignedEvents } from "../domain/kitchen-events";
import { pickRecipe, type Recipe } from "../domain/recipe";
import { hasAssignment, insertAssignment, listRecipes } from "../infra/recipe-repository";

export interface KitchenDeps {
  listRecipes: (client: PoolClient) => Promise<Recipe[]>;
  insertAssignment: (client: PoolClient, orderId: string, recipeId: string) => Promise<void>;
  hasAssignment: (client: PoolClient, orderId: string) => Promise<boolean>;
  random: () => number;
  newId: () => string;
  now: () => Date;
}

/**
 * Eventos de cocina (PLANNING §3.2): `order.created` → receta al azar y pedido a bodega;
 * `ingredients.reserved` → preparar y entregar. Corre dentro de `processOnce`, así que la
 * asignación y los eventos del outbox se confirman juntos con la marca del mensaje.
 */
export function createKitchenEventHandler(deps: KitchenDeps): EventHandler {
  return async (event, uow) => {
    const context = { newId: deps.newId, now: deps.now() };
    switch (event.type) {
      case "order.created": {
        const { orderId } = event.payload;
        const recipe = pickRecipe(await deps.listRecipes(uow.client), deps.random);
        await deps.insertAssignment(uow.client, orderId, recipe.id);
        recipeAssignedEvents(orderId, recipe, context).forEach(uow.emit);
        return;
      }
      case "ingredients.reserved": {
        const { orderId } = event.payload;
        // Bodega solo reserva lo que cocina pidió: sin asignación es un error real, que tras
        // los reintentos termina en la DLQ.
        if (!(await deps.hasAssignment(uow.client, orderId))) {
          throw new Error(`ingredients.reserved de una orden sin receta: ${orderId}`);
        }
        preparedAndDeliveredEvents(orderId, context).forEach(uow.emit);
        return;
      }
      default:
        // El filtro de la suscripción no debería dejarlo pasar; se marca y se ignora.
        logger.warn("kitchen ignored event", { type: event.type, eventId: event.eventId });
    }
  };
}

export const handler = createSqsConsumer(
  readRuntime("kitchen"),
  createKitchenEventHandler({
    listRecipes,
    insertAssignment,
    hasAssignment,
    random: Math.random,
    newId: randomUUID,
    now: () => new Date(),
  }),
);
