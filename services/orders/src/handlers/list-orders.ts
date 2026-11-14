import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime, withSweep } from "@alegra-free-lunch/shared/aws";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { MAX_LIST_LIMIT, parseListLimit, type Order } from "../domain/order";
import { listRecentOrders } from "../infra/order-repository";

export interface ListOrdersDeps {
  listOrders: (limit: number) => Promise<Order[]>;
}

export function createListOrdersHandler(deps: ListOrdersDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const limit = parseListLimit(event.queryStringParameters?.limit);
    if (limit === null) {
      return errorResponse(
        "VALIDATION_ERROR",
        `limit debe ser un entero entre 1 y ${MAX_LIST_LIMIT}`,
        { field: "limit" },
      );
    }

    try {
      const orders = await deps.listOrders(limit);
      return jsonResponse(200, { orders });
    } catch (error) {
      logger.error("list orders failed", { requestId: event.requestContext.requestId, error });
      return errorResponse("INTERNAL_ERROR", "No se pudieron listar las órdenes");
    }
  };
}

const runtime = readRuntime("orders");

// withSweep: toda Lambda del servicio barre su outbox de paso (ADR-11).
export const handler = withSweep(
  runtime,
  createListOrdersHandler({
    listOrders: async (limit) => listRecentOrders(await runtime.pool(), limit),
  }),
);
