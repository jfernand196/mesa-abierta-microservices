import { errorResponse, jsonResponse } from "@alegra-free-lunch/shared";
import { getPool } from "@alegra-free-lunch/shared/db";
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
      console.error(
        JSON.stringify({
          level: "error",
          msg: "list orders failed",
          requestId: event.requestContext.requestId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return errorResponse("INTERNAL_ERROR", "No se pudieron listar las órdenes");
    }
  };
}

export const handler = createListOrdersHandler({
  listOrders: async (limit) => listRecentOrders(await getPool(), limit),
});
