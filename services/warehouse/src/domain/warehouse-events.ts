import { createEvent, type DomainEvent, type EventContext } from "@alegra-free-lunch/shared";
import { toStockLevels, type ReservationPlan, type StockRow } from "./stock";

/**
 * Resultado de una reserva (PLANNING §4.4). `stock` es el de todos los ingredientes de la
 * receta al cerrar la transacción: tras descontar si se reservó, el vigente si falta algo.
 */
export function reservationEvent(
  orderId: string,
  plan: ReservationPlan,
  stock: readonly StockRow[],
  context: EventContext,
): DomainEvent {
  const levels = toStockLevels(stock);
  return plan.kind === "reserved"
    ? createEvent(
        "ingredients.reserved",
        { orderId, reserved: plan.reserved, stock: levels },
        context,
      )
    : createEvent(
        "ingredients.missing",
        { orderId, missing: plan.missing, stock: levels },
        context,
      );
}
