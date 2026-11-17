import { createServiceSweepHandler, readRuntime } from "@alegra-free-lunch/shared/aws";

/** Respaldo de cada hora del outbox de warehouse (PLANNING ADR-11). */
export const handler = createServiceSweepHandler(readRuntime("warehouse"));
