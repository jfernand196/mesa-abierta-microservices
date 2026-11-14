import { randomUUID } from "node:crypto";
import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime, withSweep } from "@alegra-free-lunch/shared/aws";
import { transactWithOutbox } from "@alegra-free-lunch/shared/db";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { MAX_BATCH_QUANTITY, newBatch, parseBatchQuantity, type NewBatch } from "../domain/batch";
import { insertOrders } from "../infra/order-repository";

export interface CreateOrdersDeps {
  /** Inserta las órdenes y sus eventos en una transacción con outbox (ADR-11). */
  createBatch: (batch: NewBatch) => Promise<void>;
  newId: () => string;
  now: () => Date;
}

function bodyOf(event: APIGatewayProxyEventV2): string | undefined {
  if (event.body === undefined || !event.isBase64Encoded) return event.body;
  return Buffer.from(event.body, "base64").toString("utf8");
}

export function createCreateOrdersHandler(deps: CreateOrdersDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const quantity = parseBatchQuantity(bodyOf(event));
    if (quantity === null) {
      return errorResponse(
        "VALIDATION_ERROR",
        `quantity debe ser un entero entre 1 y ${MAX_BATCH_QUANTITY}`,
        { field: "quantity" },
      );
    }

    const batch = newBatch(quantity, deps.newId, deps.now());
    try {
      await deps.createBatch(batch);
    } catch (error) {
      logger.error("create orders failed", {
        requestId: event.requestContext.requestId,
        batchId: batch.batchId,
        error,
      });
      return errorResponse("INTERNAL_ERROR", "No se pudieron crear las órdenes");
    }
    // 202 aunque la publicación tras el COMMIT haya fallado: las órdenes ya quedaron
    // confirmadas y sus eventos los publica el barrido (ADR-11).
    return jsonResponse(202, { batchId: batch.batchId, quantity, orderIds: batch.orderIds });
  };
}

const runtime = readRuntime("orders");

export const handler = withSweep(
  runtime,
  createCreateOrdersHandler({
    newId: randomUUID,
    now: () => new Date(),
    createBatch: async ({ batchId, orderIds, events }) => {
      await transactWithOutbox(
        await runtime.pool(),
        { schema: "orders", ...(runtime.publish ? { publish: runtime.publish } : {}) },
        async (uow) => {
          await insertOrders(uow.client, batchId, orderIds);
          events.forEach(uow.emit);
        },
      );
    },
  }),
);
