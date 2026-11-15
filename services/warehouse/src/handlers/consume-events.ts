import { randomUUID } from "node:crypto";
import { logger, type IngredientQuantity } from "@alegra-free-lunch/shared";
import { createSqsConsumer, readRuntime, type EventHandler } from "@alegra-free-lunch/shared/aws";
import type { UnitOfWork } from "@alegra-free-lunch/shared/db";
import { normalizeQuantities, planReservation } from "../domain/stock";
import { reservationEvent } from "../domain/warehouse-events";
import { lockStock, moveStock } from "../infra/inventory-repository";
import {
  findRequest,
  markRequest,
  saveRequest,
  type ReservationRequest,
} from "../infra/request-repository";

export interface WarehouseDeps {
  lockStock: typeof lockStock;
  moveStock: typeof moveStock;
  saveRequest: typeof saveRequest;
  findRequest: typeof findRequest;
  markRequest: typeof markRequest;
  newId: () => string;
  now: () => Date;
}

/**
 * Intenta reservar la receta completa en la transacción en curso: descuenta todo y emite
 * `ingredients.reserved`, o no descuenta nada y emite `ingredients.missing` con lo que falta.
 */
async function reserve(
  deps: WarehouseDeps,
  uow: UnitOfWork,
  { orderId, ingredients }: Pick<ReservationRequest, "orderId" | "ingredients">,
): Promise<void> {
  const needed = normalizeQuantities(ingredients);
  const stock = await deps.lockStock(
    uow.client,
    needed.map((i) => i.ingredient),
  );
  const plan = planReservation(needed, stock);
  const after =
    plan.kind === "reserved"
      ? await deps.moveStock(uow.client, "CONSUMPTION", orderId, plan.reserved)
      : stock;
  await deps.markRequest(uow.client, orderId, plan.kind === "reserved" ? "RESERVED" : "WAITING");
  uow.emit(reservationEvent(orderId, plan, after, { newId: deps.newId, now: deps.now() }));
}

/**
 * Suma la compra al inventario y reintenta la reserva de la orden en la misma transacción
 * (§4.4): el evento que sale ya trae el stock posterior a la compra.
 */
async function receivePurchase(
  deps: WarehouseDeps,
  uow: UnitOfWork,
  orderId: string,
  purchased: IngredientQuantity[],
): Promise<void> {
  const bought = normalizeQuantities(purchased);
  const request = await deps.findRequest(uow.client, orderId);
  const recipe = request?.status === "WAITING" ? normalizeQuantities(request.ingredients) : [];
  // Bloquea de una vez todo lo que se va a tocar, en orden alfabético (§5).
  await deps.lockStock(uow.client, [...bought, ...recipe].map((i) => i.ingredient).sort());
  await deps.moveStock(uow.client, "PURCHASE", orderId, bought);

  if (!request || request.status === "RESERVED") {
    // La mercancía existe igual: queda en bodega para otras órdenes.
    logger.warn("purchase without a waiting request", { orderId, status: request?.status });
    return;
  }
  await reserve(deps, uow, request);
}

/**
 * Eventos de bodega (PLANNING §3.2): `ingredients.requested` → reserva todo o nada;
 * `ingredients.purchased` → suma la compra y reintenta. Corre dentro de `processOnce`.
 */
export function createWarehouseEventHandler(deps: WarehouseDeps): EventHandler {
  return async (event, uow) => {
    switch (event.type) {
      case "ingredients.requested": {
        const { orderId, recipeId, ingredients } = event.payload;
        const normalized = normalizeQuantities(ingredients);
        await deps.saveRequest(uow.client, { orderId, recipeId, ingredients: normalized });
        await reserve(deps, uow, { orderId, ingredients: normalized });
        return;
      }
      case "ingredients.purchased":
        await receivePurchase(deps, uow, event.payload.orderId, event.payload.purchased);
        return;
      default:
        logger.warn("warehouse ignored event", { type: event.type, eventId: event.eventId });
    }
  };
}

export const handler = createSqsConsumer(
  readRuntime("warehouse"),
  createWarehouseEventHandler({
    lockStock,
    moveStock,
    saveRequest,
    findRequest,
    markRequest,
    newId: randomUUID,
    now: () => new Date(),
  }),
);
