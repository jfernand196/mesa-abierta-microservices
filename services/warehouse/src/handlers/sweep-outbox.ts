import { createSweepHandler, readRuntime } from "@alegra-free-lunch/shared/aws";

const runtime = readRuntime("warehouse");

/** Respaldo de cada hora del outbox de warehouse (PLANNING ADR-11). */
export const handler = async () => {
  if (!runtime.publish) throw new Error("Falta EVENTS_TOPIC_ARN: warehouse no puede publicar");
  return createSweepHandler({ ...runtime, publish: runtime.publish })();
};
