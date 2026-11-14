import type { ServiceName } from "@alegra-free-lunch/shared";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import { Schedule, ScheduleExpression } from "aws-cdk-lib/aws-scheduler";
import { LambdaInvoke } from "aws-cdk-lib/aws-scheduler-targets";
import { Construct } from "constructs";
import { ServiceFunction } from "./service-function";

/**
 * Cada hora en el minuto 0, igual para todos los servicios: así comparten un solo despertar
 * de Neon (PLANNING ADR-11, "Costo en Neon").
 */
export const OUTBOX_SWEEP_CRON = "cron(0 * * * ? *)";

export interface OutboxSweepProps {
  service: ServiceName;
  topic: ITopic;
}

/** Respaldo del outbox: Lambda `sweep-outbox` del servicio invocada por EventBridge Scheduler. */
export class OutboxSweep extends Construct {
  readonly function: ServiceFunction;

  constructor(scope: Construct, id: string, { service, topic }: OutboxSweepProps) {
    super(scope, id);

    this.function = new ServiceFunction(this, "Function", {
      service,
      handler: "sweep-outbox",
      topic,
    });

    new Schedule(this, "Hourly", {
      description: `Respaldo del outbox de ${service} (ADR-11)`,
      schedule: ScheduleExpression.expression(OUTBOX_SWEEP_CRON),
      target: new LambdaInvoke(this.function),
    });
  }
}
