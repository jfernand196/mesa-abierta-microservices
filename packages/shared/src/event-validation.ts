import { EVENT_TYPES, type DomainEvent, type EventType } from "./events";
import { isIngredient } from "./ingredients";

/** `null` si el valor es válido; si no, el campo que falla. */
type Check = (value: unknown, path: string) => string | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const check =
  (valid: (value: unknown) => boolean): Check =>
  (value, path) =>
    valid(value) ? null : path;

const uuid = check((v) => typeof v === "string" && UUID.test(v));
const text = check((v) => typeof v === "string" && v.trim().length > 0);
const isoDate = check((v) => typeof v === "string" && !Number.isNaN(Date.parse(v)));
const positiveInt = check((v) => Number.isInteger(v) && (v as number) > 0);
const nonNegativeInt = check((v) => Number.isInteger(v) && (v as number) >= 0);
const ingredient = check(isIngredient);

function shape(fields: Record<string, Check>): Check {
  return (value, path) => {
    if (!isRecord(value)) return path;
    for (const [key, field] of Object.entries(fields)) {
      const error = field(value[key], `${path}.${key}`);
      if (error) return error;
    }
    return null;
  };
}

function nonEmptyList(item: Check): Check {
  return (value, path) => {
    if (!Array.isArray(value) || value.length === 0) return path;
    for (const [i, element] of value.entries()) {
      const error = item(element, `${path}[${i}]`);
      if (error) return error;
    }
    return null;
  };
}

const quantities = nonEmptyList(shape({ ingredient, quantity: positiveInt }));
const stock = nonEmptyList(
  shape({ ingredient, stockAfter: nonNegativeInt, stockVersion: nonNegativeInt }),
);

/** Contrato de §4.4 en runtime: los campos extra se ignoran (compatibilidad hacia adelante). */
const PAYLOADS: Record<EventType, Check> = {
  "order.created": shape({ orderId: uuid, batchId: uuid }),
  "order.recipe_assigned": shape({ orderId: uuid, recipeId: text }),
  "ingredients.requested": shape({ orderId: uuid, recipeId: text, ingredients: quantities }),
  "ingredients.reserved": shape({ orderId: uuid, reserved: quantities, stock }),
  "ingredients.missing": shape({ orderId: uuid, missing: quantities, stock }),
  "ingredients.purchased": shape({ orderId: uuid, purchased: quantities }),
  "order.preparing": shape({ orderId: uuid }),
  "order.delivered": shape({ orderId: uuid }),
};

const isEventType = (value: unknown): value is EventType =>
  typeof value === "string" && (EVENT_TYPES as readonly string[]).includes(value);

const envelope = shape({
  eventId: uuid,
  type: check(isEventType),
  version: check((v) => v === 1),
  occurredAt: isoDate,
  correlationId: text,
});

export class InvalidEventError extends Error {
  constructor(readonly field: string) {
    super(`Evento inválido: ${field}`);
    this.name = "InvalidEventError";
  }
}

/** Valida un mensaje que llega de SQS contra el contrato de eventos. Lanza `InvalidEventError`. */
export function parseEvent(body: string): DomainEvent {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    throw new InvalidEventError("body (no es JSON)");
  }
  const error = envelope(value, "event");
  if (error) throw new InvalidEventError(error);
  const event = value as { type: EventType; payload: unknown };
  const payloadError = PAYLOADS[event.type](event.payload, "event.payload");
  if (payloadError) throw new InvalidEventError(payloadError);
  return value as DomainEvent;
}
