import { randomUUID } from "node:crypto";
import { errorResponse, jsonResponse, logger, type AskResponse } from "@alegra-free-lunch/shared";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { createAgent, type AgentResult } from "../domain/agent";
import { parseAskRequest, type ValidAskRequest } from "../domain/ask-request";
import { newDraft, toOrderDraft } from "../domain/draft";
import { claudeMessages } from "../infra/claude";
import { createRateLimiter } from "../infra/rate-limiter";
import { bodyOf, readAiRuntime } from "../infra/runtime";

export interface AskDeps {
  /** `false` si la IP o el total del minuto ya llegaron al límite. */
  allow: (sourceIp: string, now: Date) => Promise<boolean>;
  ask: (request: ValidAskRequest) => Promise<AgentResult>;
  now: () => Date;
}

export function createAskHandler(deps: AskDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const request = parseAskRequest(bodyOf(event));
    if ("error" in request) {
      return errorResponse("VALIDATION_ERROR", request.error, { field: request.field });
    }

    const { requestId, http } = event.requestContext;
    try {
      if (!(await deps.allow(http.sourceIp, deps.now()))) {
        return errorResponse(
          "RATE_LIMITED",
          "Hiciste muchas preguntas seguidas. Espera un minuto y vuelve a intentar.",
        );
      }
      const result = await deps.ask(request);
      const body: AskResponse = { conversationId: request.conversationId, ...result };
      return jsonResponse(200, body);
    } catch (error) {
      logger.error("ai ask failed", { requestId, conversationId: request.conversationId, error });
      return errorResponse("INTERNAL_ERROR", "El asistente no está disponible. Intenta de nuevo.");
    }
  };
}

const runtime = readAiRuntime();
const createMessage = claudeMessages(runtime.apiKeyParameter);

export const handler = createAskHandler({
  now: () => new Date(),
  allow: createRateLimiter(runtime.tableName, runtime.doc),
  ask: (request) =>
    createAgent({
      createMessage,
      logger,
      clock: Date.now,
      ports: {
        inventory: runtime.services.inventory,
        ordersSummary: runtime.services.ordersSummary,
        purchases: runtime.services.purchases,
        recipes: runtime.services.recipes,
        createDraft: async (dishes) => {
          const draft = newDraft(dishes, {
            id: randomUUID(),
            conversationId: request.conversationId,
            now: new Date(),
          });
          await runtime.drafts.save(draft);
          return toOrderDraft(draft);
        },
      },
    })(request),
});
