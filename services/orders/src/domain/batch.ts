import { MAX_BATCH_QUANTITY, type DomainEvent } from "@alegra-free-lunch/shared";

export { MAX_BATCH_QUANTITY };

/** Valida el cuerpo de `POST /orders` (`{ "quantity": n }`); `null` si no es un entero de 1 a 500. */
export function parseBatchQuantity(body: string | undefined): number | null {
  if (!body) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { quantity } = parsed as { quantity?: unknown };
  if (typeof quantity !== "number" || !Number.isInteger(quantity)) return null;
  return quantity >= 1 && quantity <= MAX_BATCH_QUANTITY ? quantity : null;
}

export interface NewBatch {
  batchId: string;
  orderIds: string[];
  /** Un `order.created` por orden, para el outbox. */
  events: DomainEvent[];
}

/** Lote de órdenes PENDING de un pedido del gerente, con sus eventos (PLANNING §3.3). */
export function newBatch(quantity: number, newId: () => string, now: Date): NewBatch {
  const batchId = newId();
  const orderIds = Array.from({ length: quantity }, () => newId());
  const occurredAt = now.toISOString();
  const events: DomainEvent[] = orderIds.map((orderId) => ({
    eventId: newId(),
    type: "order.created",
    version: 1,
    occurredAt,
    correlationId: orderId,
    payload: { orderId, batchId },
  }));
  return { batchId, orderIds, events };
}
