import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewBatch } from "../src/domain/batch";
import { createCreateOrdersHandler } from "../src/handlers/create-orders";

const event = (body?: string, isBase64Encoded = false) =>
  ({
    body,
    isBase64Encoded,
    requestContext: { requestId: "req-1" },
  }) as unknown as APIGatewayProxyEventV2;

function handler(createBatch = vi.fn<(batch: NewBatch) => Promise<void>>().mockResolvedValue()) {
  let n = 0;
  return {
    createBatch,
    handle: createCreateOrdersHandler({
      createBatch,
      newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
      now: () => new Date("2026-11-13T15:04:05.000Z"),
    }),
  };
}

beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

describe("create-orders handler", () => {
  it("crea el lote y responde 202 con el batchId y las órdenes", async () => {
    const { createBatch, handle } = handler();
    const res = await handle(event('{"quantity":3}'));

    expect(res.statusCode).toBe(202);
    const body = JSON.parse(res.body ?? "") as {
      batchId: string;
      quantity: number;
      orderIds: string[];
    };
    expect(body.quantity).toBe(3);
    expect(body.orderIds).toHaveLength(3);

    const [batch] = createBatch.mock.calls[0] ?? [];
    expect(batch?.batchId).toBe(body.batchId);
    expect(batch?.events.map((e) => e.payload)).toEqual(
      body.orderIds.map((orderId) => ({ orderId, batchId: body.batchId })),
    );
  });

  it("acepta el cuerpo en base64", async () => {
    const { handle } = handler();
    const res = await handle(event(Buffer.from('{"quantity":2}').toString("base64"), true));
    expect(res.statusCode).toBe(202);
  });

  it.each([undefined, "{}", '{"quantity":0}', '{"quantity":501}', '{"quantity":"3"}'])(
    "responde 400 con field quantity para %j",
    async (body) => {
      const { createBatch, handle } = handler();
      const res = await handle(event(body));

      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body ?? "")).toMatchObject({
        error: { code: "VALIDATION_ERROR", details: { field: "quantity" } },
      });
      expect(createBatch).not.toHaveBeenCalled();
    },
  );

  it("responde 500 sin filtrar el error interno", async () => {
    const { handle } = handler(
      vi.fn<(batch: NewBatch) => Promise<void>>().mockRejectedValue(new Error("password failed")),
    );
    const res = await handle(event('{"quantity":1}'));

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("password");
  });
});
