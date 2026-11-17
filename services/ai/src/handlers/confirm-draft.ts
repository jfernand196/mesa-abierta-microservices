import {
  errorResponse,
  jsonResponse,
  logger,
  type ConfirmDraftResponse,
} from "@alegra-free-lunch/shared";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { isUuid } from "../domain/ask-request";
import type { ConfirmOutcome } from "../domain/draft";
import { readAiRuntime } from "../infra/runtime";
import type { CreatedBatch } from "../infra/services-api";

export interface ConfirmDraftDeps {
  confirm: (id: string, now: Date) => Promise<ConfirmOutcome>;
  revert: (id: string) => Promise<void>;
  attachBatch: (id: string, batchId: string) => Promise<void>;
  createOrders: (quantity: number) => Promise<CreatedBatch>;
  now: () => Date;
}

const FAILURES = {
  not_found: () => errorResponse("NOT_FOUND", "No encontramos ese borrador de pedido."),
  expired: () =>
    errorResponse("NOT_FOUND", "El borrador venció (15 minutos). Pídele al asistente uno nuevo."),
  already_confirmed: () => errorResponse("CONFLICT", "Este pedido ya fue confirmado."),
};

/**
 * `POST /ai/drafts/{id}/confirm`: el gerente aprueba el borrador con un clic y recién entonces se
 * crea el pedido real (ADR-07). La escritura condicional evita dos pedidos con un doble clic.
 */
export function createConfirmDraftHandler(deps: ConfirmDraftDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const id = event.pathParameters?.id;
    if (!isUuid(id))
      return errorResponse("VALIDATION_ERROR", "id debe ser un UUID", { field: "id" });

    const log = logger.child({ requestId: event.requestContext.requestId, draftId: id });
    let outcome: ConfirmOutcome;
    try {
      outcome = await deps.confirm(id, deps.now());
    } catch (error) {
      log.error("confirm draft failed", { error });
      return errorResponse("INTERNAL_ERROR", "No se pudo confirmar el pedido. Intenta de nuevo.");
    }
    if (outcome.kind !== "confirmed") return FAILURES[outcome.kind]();

    const { dishes } = outcome.draft;
    let created: CreatedBatch;
    try {
      created = await deps.createOrders(dishes);
    } catch (error) {
      log.error("create orders from draft failed", { error });
      // Vuelve a PENDING para que el gerente pueda reintentar con el mismo borrador.
      await deps
        .revert(id)
        .catch((revertError: unknown) => log.error("revert draft failed", { error: revertError }));
      return errorResponse("INTERNAL_ERROR", "No se pudo crear el pedido. Intenta de nuevo.");
    }

    // El pedido ya existe: si guardar el lote falla, solo se pierde la referencia en el borrador.
    await deps
      .attachBatch(id, created.batchId)
      .catch((error: unknown) => log.warn("attach batch failed", { error }));
    log.info("draft confirmed", { batchId: created.batchId, dishes });
    const body: ConfirmDraftResponse = { draftId: id, batchId: created.batchId, quantity: dishes };
    return jsonResponse(200, body);
  };
}

const runtime = readAiRuntime();

export const handler = createConfirmDraftHandler({
  now: () => new Date(),
  ...runtime.drafts,
  createOrders: runtime.services.createOrders,
});
