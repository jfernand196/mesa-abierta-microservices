import type { Purchase } from "@alegra-free-lunch/shared";
import { describe, expect, it } from "vitest";
import { runTool, ToolInputError, type ToolPorts } from "../src/domain/tools";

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
