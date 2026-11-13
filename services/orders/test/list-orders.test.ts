import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { describe, expect, it, vi } from "vitest";
import type { Order } from "../src/domain/order";
import { parseListLimit } from "../src/domain/order";
import { createListOrdersHandler } from "../src/handlers/list-orders";

const event = (limit?: string) =>
  ({
    queryStringParameters: limit === undefined ? undefined : { limit },
    requestContext: { requestId: "req-1" },
  }) as unknown as APIGatewayProxyEventV2;

const order: Order = {
  id: "7b0b5a3e-1c55-4a5f-9a43-2f5d8f0c1a11",
  batchId: "0b5c4e2a-9d1f-4c7e-8a6b-3e2f1d0c9b8a",
  status: "PENDING",
  recipeId: null,
  createdAt: "2026-11-13T15:04:05.000Z",
  updatedAt: "2026-11-13T15:04:05.000Z",
  deliveredAt: null,
};

describe("parseListLimit", () => {
  it.each([
    [undefined, 50],
    ["1", 1],
    ["100", 100],
  ])("acepta %s", (raw, expected) => {
    expect(parseListLimit(raw)).toBe(expected);
  });

  it.each(["0", "101", "-1", "1.5", "abc", "", " 5"])("rechaza %j", (raw) => {
    expect(parseListLimit(raw)).toBeNull();
  });
});

describe("list-orders handler", () => {
  it("devuelve las órdenes con el límite pedido", async () => {
    const listOrders = vi.fn().mockResolvedValue([order]);
    const res = await createListOrdersHandler({ listOrders })(event("10"));

    expect(listOrders).toHaveBeenCalledWith(10);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body ?? "")).toEqual({ orders: [order] });
  });

  it("responde 400 sin tocar la base si limit es inválido", async () => {
    const listOrders = vi.fn();
    const res = await createListOrdersHandler({ listOrders })(event("abc"));

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body ?? "")).toMatchObject({
      error: { code: "VALIDATION_ERROR", details: { field: "limit" } },
    });
    expect(listOrders).not.toHaveBeenCalled();
  });

  it("responde 500 sin filtrar el error interno", async () => {
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const listOrders = vi.fn().mockRejectedValue(new Error("password authentication failed"));
    const res = await createListOrdersHandler({ listOrders })(event());

    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body ?? "")).toEqual({
      error: { code: "INTERNAL_ERROR", message: "No se pudieron listar las órdenes" },
    });
    expect(res.body).not.toContain("password");
    // El detalle va solo a los logs, con el requestId (PLANNING §3.2).
    expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toMatchObject({
      level: "error",
      requestId: expect.any(String) as unknown,
      error: { message: "password authentication failed" },
    });
  });
});
