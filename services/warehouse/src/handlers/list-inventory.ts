import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime, withSweep } from "@alegra-free-lunch/shared/aws";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { listInventory, type InventoryItem } from "../infra/inventory-repository";

export interface ListInventoryDeps {
  listInventory: () => Promise<InventoryItem[]>;
}

export function createListInventoryHandler(deps: ListInventoryDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    try {
      const inventory = await deps.listInventory();
      return jsonResponse(200, { inventory });
    } catch (error) {
      logger.error("list inventory failed", { requestId: event.requestContext.requestId, error });
      return errorResponse("INTERNAL_ERROR", "No se pudo consultar el inventario");
    }
  };
}

const runtime = readRuntime("warehouse");

// withSweep: toda Lambda del servicio barre su outbox de paso (ADR-11).
export const handler = withSweep(
  runtime,
  createListInventoryHandler({
    listInventory: async () => listInventory(await runtime.pool()),
  }),
);
