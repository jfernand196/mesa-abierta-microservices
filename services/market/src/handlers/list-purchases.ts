import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime, withSweep } from "@alegra-free-lunch/shared/aws";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { MAX_LIST_LIMIT, parseListLimit, type Purchase } from "../domain/purchase-list";
import { listPurchases } from "../infra/purchase-repository";

export interface ListPurchasesDeps {
  listPurchases: (limit: number) => Promise<Purchase[]>;
}

export function createListPurchasesHandler(deps: ListPurchasesDeps) {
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
      const purchases = await deps.listPurchases(limit);
      return jsonResponse(200, { purchases });
    } catch (error) {
      logger.error("list purchases failed", { requestId: event.requestContext.requestId, error });
      return errorResponse("INTERNAL_ERROR", "No se pudieron listar las compras");
    }
  };
}

const runtime = readRuntime("market");

// withSweep: toda Lambda del servicio barre su outbox de paso (ADR-11).
export const handler = withSweep(
  runtime,
  createListPurchasesHandler({
    listPurchases: async (limit) => listPurchases(await runtime.pool(), limit),
  }),
);
