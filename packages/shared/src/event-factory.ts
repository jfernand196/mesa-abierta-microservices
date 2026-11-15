import type { DomainEvent, EventPayloads, EventType } from "./events";

/** Fuentes de id y hora inyectadas, para que el dominio sea determinista en los tests. */
export interface EventContext {
  newId: () => string;
  now: Date;
}

/** Sobre de §4.4 para un evento de una orden: el `orderId` es el `correlationId`. */
export function createEvent<T extends EventType>(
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
