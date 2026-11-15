import { describe, expect, it } from "vitest";
import {
  normalizeQuantities,
  planReservation,
  toStockLevels,
  type StockRow,
} from "../src/domain/stock";
import { reservationEvent } from "../src/domain/warehouse-events";

const ORDER_ID = "00000000-0000-4000-8000-000000000001";
const context = { newId: () => "e1", now: new Date("2026-11-14T12:00:00.000Z") };

const stock: StockRow[] = [
  { ingredient: "tomato", quantity: 0, version: 9 },
  { ingredient: "chicken", quantity: 3, version: 7 },
  { ingredient: "lemon", quantity: 2, version: 4 },
];

describe("normalizeQuantities", () => {
  it("suma ingredientes repetidos y ordena alfabéticamente (orden de bloqueo)", () => {
    expect(
      normalizeQuantities([
        { ingredient: "tomato", quantity: 1 },
        { ingredient: "cheese", quantity: 1 },
        { ingredient: "tomato", quantity: 2 },
      ]),
    ).toEqual([
      { ingredient: "cheese", quantity: 1 },
      { ingredient: "tomato", quantity: 3 },
    ]);
  });
});

describe("planReservation", () => {
  it("reserva la receta completa si alcanza para todo", () => {
    const plan = planReservation(
      [
        { ingredient: "lemon", quantity: 2 },
        { ingredient: "chicken", quantity: 3 },
      ],
      stock,
    );
    expect(plan).toEqual({
      kind: "reserved",
      reserved: [
        { ingredient: "chicken", quantity: 3 },
        { ingredient: "lemon", quantity: 2 },
      ],
    });
  });

  it("si falta algo no reserva nada y reporta solo lo que falta de cada ingrediente", () => {
    const plan = planReservation(
      [
        { ingredient: "chicken", quantity: 1 },
        { ingredient: "lemon", quantity: 3 },
        { ingredient: "tomato", quantity: 2 },
      ],
      stock,
    );
    expect(plan).toEqual({
      kind: "missing",
      missing: [
        { ingredient: "lemon", quantity: 1 },
        { ingredient: "tomato", quantity: 2 },
      ],
    });
  });
});

describe("eventos de bodega", () => {
  it("ingredients.missing lleva el stock vigente de todos los ingredientes, en orden y con versión", () => {
    const plan = planReservation([{ ingredient: "tomato", quantity: 1 }], stock);

    expect(reservationEvent(ORDER_ID, plan, stock, context)).toEqual({
      eventId: "e1",
      type: "ingredients.missing",
      version: 1,
      occurredAt: "2026-11-14T12:00:00.000Z",
      correlationId: ORDER_ID,
      payload: {
        orderId: ORDER_ID,
        missing: [{ ingredient: "tomato", quantity: 1 }],
        stock: [
          { ingredient: "chicken", stockAfter: 3, stockVersion: 7 },
          { ingredient: "lemon", stockAfter: 2, stockVersion: 4 },
          { ingredient: "tomato", stockAfter: 0, stockVersion: 9 },
        ],
      },
    });
  });

  it("ingredients.reserved lleva lo reservado y el stock posterior", () => {
    const plan = planReservation([{ ingredient: "lemon", quantity: 1 }], stock);
    const after: StockRow[] = [{ ingredient: "lemon", quantity: 1, version: 5 }];

    expect(reservationEvent(ORDER_ID, plan, after, context)).toMatchObject({
      type: "ingredients.reserved",
      payload: {
        reserved: [{ ingredient: "lemon", quantity: 1 }],
        stock: toStockLevels(after),
      },
    });
  });
});
