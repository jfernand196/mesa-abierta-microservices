import { createSweepHandler, readRuntime } from "@alegra-free-lunch/shared/aws";

const runtime = readRuntime("orders");

/** Respaldo de cada hora del outbox de orders (PLANNING ADR-11). */
export const handler = async () => {
  if (!runtime.publish) throw new Error("Falta EVENTS_TOPIC_ARN: orders no puede publicar");
  return createSweepHandler({ ...runtime, publish: runtime.publish })();
};
