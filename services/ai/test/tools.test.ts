import type { Purchase } from "@alegra-free-lunch/shared";
import { describe, expect, it } from "vitest";
import { runTool, ToolInputError, type ToolPorts } from "../src/domain/tools";

const stock = (ingredient: string, quantity: number) => ({ ingredient, quantity, stockVersion: 1 });

const purchase = (
  ingredient: Purchase["ingredient"],
  quantitySold: number,
  createdAt: string,
): Purchase => ({
  id: 1,
  orderId: "o",
  ingredient,
  requested: 2,
  quantitySold,
  attempt: 1,
  createdAt,
});

const ports = {
  purchases: () =>
    Promise.resolve([
      purchase("tomato", 0, "2026-11-15T15:00:00Z"),
      purchase("tomato", 2, "2026-11-15T15:01:00Z"),
      // 23:00 del 14 de noviembre en Bogotá: no es de hoy.
      purchase("lemon", 0, "2026-11-15T04:00:00Z"),
    ]),
} as unknown as ToolPorts;
const NOW = new Date("2026-11-15T20:00:00Z");

describe("get_purchase_history", () => {
  it("filtra las compras fallidas de hoy en Bogotá", async () => {
    const result = await runTool(
      "get_purchase_history",
      { onlyFailed: true, todayOnly: true },
      ports,
      NOW,
    );

    // 15:00 UTC son las 10:00 a. m. en Bogotá: la hora llega ya convertida, sin la UTC.
    expect(result).toMatchObject({
      count: 1,
      purchases: [{ ingredient: "tomato", quantitySold: 0 }],
    });
    const [failed] = (result as { purchases: Record<string, unknown>[] }).purchases;
    expect(failed).not.toHaveProperty("createdAt");
    expect(String(failed?.createdAtBogota)).toMatch(/15\/11\/(20)?26.* 10:00:00/);
  });

  it("rechaza un ingrediente que no existe para que el modelo corrija", async () => {
    await expect(
      runTool("get_purchase_history", { ingredient: "pizza" }, ports, NOW),
    ).rejects.toThrow(ToolInputError);
  });
});

describe("get_inventory", () => {
  const inventoryPorts = {
    inventory: () =>
      Promise.resolve([
        stock("lemon", 0),
        stock("rice", 1),
        stock("onion", 2),
        stock("cheese", 3),
        stock("meat", 5),
      ]),
  } as unknown as ToolPorts;

  it("devuelve calculadas las listas de agotados y de poco stock", async () => {
    const result = (await runTool("get_inventory", {}, inventoryPorts, NOW)) as {
      outOfStock: { ingredient: string }[];
      lowStock: { ingredient: string }[];
    };
    expect(result.outOfStock.map((i) => i.ingredient)).toEqual(["lemon"]);
    expect(result.lowStock.map((i) => i.ingredient)).toEqual(["rice", "onion"]);
  });

  it("deja las listas vacías si todo tiene stock suficiente", async () => {
    const full = { inventory: () => Promise.resolve([stock("meat", 5)]) } as unknown as ToolPorts;
    const result = (await runTool("get_inventory", {}, full, NOW)) as Record<string, unknown[]>;
    expect(result.outOfStock).toEqual([]);
    expect(result.lowStock).toEqual([]);
  });
});
