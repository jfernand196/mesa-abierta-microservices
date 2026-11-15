import { createSweepHandler, readRuntime } from "@alegra-free-lunch/shared/aws";

const runtime = readRuntime("market");

/** Respaldo de cada hora del outbox de market (PLANNING ADR-11). */
export const handler = async () => {
  if (!runtime.publish) throw new Error("Falta EVENTS_TOPIC_ARN: market no puede publicar");
  return createSweepHandler({ ...runtime, publish: runtime.publish })();
};
