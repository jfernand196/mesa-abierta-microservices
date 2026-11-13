import { getPool } from "@alegra-free-lunch/shared";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { MAX_LIST_LIMIT, parseListLimit, type Order } from "../domain/order";
import { listRecentOrders } from "../infra/order-repository";

export interface ListOrdersDeps {
  listOrders: (limit: number) => Promise<Order[]>;
}

const json = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export function createListOrdersHandler(deps: ListOrdersDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const limit = parseListLimit(event.queryStringParameters?.limit);
    if (limit === null) {
      return json(400, { error: `limit debe ser un entero entre 1 y ${MAX_LIST_LIMIT}` });
    }

    try {
      const orders = await deps.listOrders(limit);
      return json(200, { orders });
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          msg: "list orders failed",
          requestId: event.requestContext.requestId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return json(500, { error: "No se pudieron listar las órdenes" });
    }
  };
}

export const handler = createListOrdersHandler({
  listOrders: async (limit) => listRecentOrders(await getPool(), limit),
});
