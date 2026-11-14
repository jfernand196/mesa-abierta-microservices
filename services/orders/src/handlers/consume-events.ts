import { logger } from "@alegra-free-lunch/shared";
import { createSqsConsumer, readRuntime, type EventHandler } from "@alegra-free-lunch/shared/aws";
import type { PoolClient } from "pg";
import { orderTransition, type OrderTransition } from "../domain/order-transition";
import { applyTransition } from "../infra/order-repository";

export interface OrdersEventDeps {
  applyTransition: (client: PoolClient, transition: OrderTransition) => Promise<boolean>;
}

/**
 * Proyección de estados de orders (PLANNING §3.2). Corre dentro de `processOnce`, así que el
 * cambio de la orden se confirma junto con la marca del mensaje. No emite eventos.
 */
export function createOrdersEventHandler(deps: OrdersEventDeps): EventHandler {
  return async (event, uow) => {
    const transition = orderTransition(event);
    if (!transition) {
      logger.warn("orders ignored event", { type: event.type, eventId: event.eventId });
      return;
    }
    // La orden se confirma antes de publicar order.created (outbox): si no existe es un error
    // real, que tras los reintentos termina en la DLQ.
    if (!(await deps.applyTransition(uow.client, transition))) {
      throw new Error(`${event.type} de una orden que no existe: ${transition.orderId}`);
    }
  };
}

export const handler = createSqsConsumer(
  readRuntime("orders"),
  createOrdersEventHandler({ applyTransition }),
);
