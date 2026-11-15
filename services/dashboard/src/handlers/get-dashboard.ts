import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime } from "@alegra-free-lunch/shared/aws";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { buildDashboardView, type DashboardSnapshot } from "../domain/dashboard-view";
import { readSnapshot } from "../infra/view-repository";

export interface GetDashboardDeps {
  readSnapshot: () => Promise<DashboardSnapshot>;
}

export function createGetDashboardHandler(deps: GetDashboardDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    try {
      return jsonResponse(200, buildDashboardView(await deps.readSnapshot()));
    } catch (error) {
      logger.error("get dashboard failed", { requestId: event.requestContext.requestId, error });
      return errorResponse("INTERNAL_ERROR", "No se pudo consultar el tablero");
    }
  };
}

// Sin withSweep: dashboard no publica eventos, así que no tiene outbox que barrer.
const runtime = readRuntime("dashboard");

export const handler = createGetDashboardHandler({
  readSnapshot: async () => readSnapshot(await runtime.pool()),
});
