import type { Ingredient, IngredientQuantity } from "./ingredients";

/** Stock de un ingrediente al cerrar la transacción de bodega (PLANNING §4.4). */
export interface StockLevel {
  ingredient: Ingredient;
  stockAfter: number;
  /** Crece con cada cambio del ingrediente: la proyección descarta eventos atrasados. */
  stockVersion: number;
}

/** Contrato de cada evento: tipo → `payload` (PLANNING §4.4). */
export interface EventPayloads {
  "order.created": { orderId: string; batchId: string };
  "order.recipe_assigned": { orderId: string; recipeId: string };
  "ingredients.requested": {
    orderId: string;
    recipeId: string;
    ingredients: IngredientQuantity[];
  };
  "ingredients.reserved": {
    orderId: string;
    reserved: IngredientQuantity[];
    stock: StockLevel[];
  };
  "ingredients.missing": {
    orderId: string;
    missing: IngredientQuantity[];
    stock: StockLevel[];
  };
  /** Sin stock: la plaza no es dueña del inventario. */
  "ingredients.purchased": { orderId: string; purchased: IngredientQuantity[] };
  "order.preparing": { orderId: string };
  "order.delivered": { orderId: string };
}

export type EventType = keyof EventPayloads;

export const EVENT_TYPES = [
  "order.created",
  "order.recipe_assigned",
  "ingredients.requested",
  "ingredients.reserved",
  "ingredients.missing",
  "ingredients.purchased",
  "order.preparing",
  "order.delivered",
] as const satisfies readonly EventType[];

export interface EventEnvelope<TType extends EventType> {
  eventId: string;
  type: TType;
  version: 1;
  /** ISO 8601 en UTC. */
  occurredAt: string;
  /** El `orderId`: sigue un plato por todos los servicios en los logs. */
  correlationId: string;
  payload: EventPayloads[TType];
}

/** Unión discriminada por `type`: un `switch (event.type)` estrecha el `payload`. */
export type DomainEvent = { [T in EventType]: EventEnvelope<T> }[EventType];
