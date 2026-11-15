import { logger } from "@alegra-free-lunch/shared";
import { createSqsConsumer, readRuntime, type EventHandler } from "@alegra-free-lunch/shared/aws";
import { projectEvent } from "../domain/projection";
import { applyProjection } from "../infra/projection-repository";

export interface DashboardEventDeps {
  applyProjection: typeof applyProjection;
}

/**
 * Proyección de lectura del dashboard (ADR-10). Corre dentro de `processOnce`, así que el cambio
 * se confirma junto con la marca del mensaje. No emite eventos.
 */
export function createDashboardEventHandler(deps: DashboardEventDeps): EventHandler {
  return async (event, uow) => {
    const projection = projectEvent(event);
    if (!projection) {
      logger.warn("dashboard ignored event", { type: event.type, eventId: event.eventId });
      return;
    }
    await deps.applyProjection(uow.client, projection);
  };
}

export const handler = createSqsConsumer(
  readRuntime("dashboard"),
  createDashboardEventHandler({ applyProjection }),
);
