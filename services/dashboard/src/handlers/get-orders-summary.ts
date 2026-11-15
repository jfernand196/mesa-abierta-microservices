import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime } from "@alegra-free-lunch/shared/aws";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import {
  buildOrdersSummary,
  parseSummaryRange,
  type SummaryRange,
  type SummaryRow,
} from "../domain/orders-summary";
import { readOrdersSummary } from "../infra/summary-repository";

export interface GetOrdersSummaryDeps {
  readSummary: (range: SummaryRange) => Promise<SummaryRow>;
  now: () => Date;
}

export function createGetOrdersSummaryHandler(deps: GetOrdersSummaryDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const range = parseSummaryRange(event.queryStringParameters ?? {}, deps.now());
    if ("error" in range) {
      return errorResponse("VALIDATION_ERROR", range.error, { field: range.field });
    }

    try {
      return jsonResponse(200, buildOrdersSummary(range, await deps.readSummary(range)));
    } catch (error) {
      logger.error("get orders summary failed", {
        requestId: event.requestContext.requestId,
        error,
      });
      return errorResponse("INTERNAL_ERROR", "No se pudo consultar el resumen de órdenes");
    }
  };
}

// Sin withSweep: dashboard no publica eventos, así que no tiene outbox que barrer.
const runtime = readRuntime("dashboard");

export const handler = createGetOrdersSummaryHandler({
  now: () => new Date(),
  readSummary: async (range) => readOrdersSummary(await runtime.pool(), range),
});
