import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buyAll,
  buyWithRetries,
  PlazaError,
  purchasedEvent,
  retryDelayMs,
  visibilityBackoffSeconds,
  type PurchaseAttempt,
  type PurchasePorts,
} from "../src/domain/purchase";
import { parseListLimit } from "../src/domain/purchase-list";

beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

/** Plaza simulada que responde en orden lo que se le indique por ingrediente. */
function ports(script: Record<string, (number | Error)[]>) {
  const attempts: PurchaseAttempt[] = [];
  const sleeps: number[] = [];
  const p: PurchasePorts = {
    buy: (ingredient) => {
      const next = script[ingredient]?.shift() ?? 0;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    record: (attempt) => {
      attempts.push(attempt);
      return Promise.resolve();
    },
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
  };
  return { p, attempts, sleeps };
}

describe("backoff", () => {
  it("visibilidad sin compras: 5, 10, 20, 40 y luego 60 s (ADR-11)", () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(visibilityBackoffSeconds)).toEqual([
      5, 10, 20, 40, 60, 60, 60,
    ]);
    expect(visibilityBackoffSeconds(0)).toBe(5);
  });

  it("entre intentos: cientos de ms con jitter", () => {
    expect(retryDelayMs(1, () => 0)).toBe(200);
    expect(retryDelayMs(2, () => 0.99)).toBe(499);
  });
});

describe("buyWithRetries", () => {
  it("para en cuanto consigue lo que falta y registra cada intento", async () => {
    const { p, attempts, sleeps } = ports({ tomato: [0, 3] });

    const bought = await buyWithRetries({ ingredient: "tomato", quantity: 2 }, p);

    expect(bought).toBe(3);
    expect(attempts).toEqual([
      { ingredient: "tomato", requested: 2, quantitySold: 0, attempt: 1 },
      { ingredient: "tomato", requested: 2, quantitySold: 3, attempt: 2 },
    ]);
    expect(sleeps).toEqual([250]);
  });

  it("hace como máximo 3 intentos y registra también los ceros", async () => {
    const { p, attempts } = ports({ lemon: [0, 1, 0, 4] });

    const bought = await buyWithRetries({ ingredient: "lemon", quantity: 3 }, p);

    expect(bought).toBe(1);
    expect(attempts.map((a) => [a.requested, a.quantitySold])).toEqual([
      [3, 0],
      [3, 1],
      [2, 0],
    ]);
  });

  it("reintenta un error transitorio y deja de intentar con un 4xx", async () => {
    const transient = ports({ rice: [new PlazaError("500", true), 2] });
    expect(await buyWithRetries({ ingredient: "rice", quantity: 2 }, transient.p)).toBe(2);
    expect(transient.attempts.map((a) => a.quantitySold)).toEqual([0, 2]);

    const rejected = ports({ rice: [new PlazaError("400", false), 2] });
    expect(await buyWithRetries({ ingredient: "rice", quantity: 2 }, rejected.p)).toBe(0);
    expect(rejected.attempts).toHaveLength(1);
  });
});

describe("buyAll", () => {
  it("compra los ingredientes en paralelo y devuelve solo lo conseguido", async () => {
    const { p } = ports({ tomato: [1], onion: [0, 0, 0] });
    let inFlight = 0;
    let maxInFlight = 0;
    const buy = p.buy;
    p.buy = async (ingredient) => {
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await Promise.resolve();
      inFlight--;
      return buy(ingredient);
    };

    const bought = await buyAll(
      [
        { ingredient: "tomato", quantity: 1 },
        { ingredient: "onion", quantity: 1 },
      ],
      p,
    );

    expect(bought).toEqual([{ ingredient: "tomato", quantity: 1 }]);
    expect(maxInFlight).toBe(2);
  });
});

describe("eventos y validación", () => {
  it("ingredients.purchased no lleva stock", () => {
    const orderId = "00000000-0000-4000-8000-000000000001";
    const event = purchasedEvent(orderId, [{ ingredient: "tomato", quantity: 3 }], {
      newId: () => "e1",
      now: new Date("2026-11-14T12:00:00.000Z"),
    });
    expect(event).toMatchObject({
      type: "ingredients.purchased",
      correlationId: orderId,
      payload: { orderId, purchased: [{ ingredient: "tomato", quantity: 3 }] },
    });
    expect(event.payload).not.toHaveProperty("stock");
  });

  it("limit de GET /purchases: 50 por defecto, entero entre 1 y 100", () => {
    expect(parseListLimit(undefined)).toBe(50);
    expect(parseListLimit("100")).toBe(100);
    expect(parseListLimit("0")).toBeNull();
    expect(parseListLimit("abc")).toBeNull();
  });
});
