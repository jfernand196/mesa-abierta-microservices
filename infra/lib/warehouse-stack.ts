import { Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { OutboxSweep } from "./outbox-sweep";
import { ServiceFunction } from "./service-function";
import { ServiceQueue } from "./service-queue";

export interface WarehouseStackProps extends StackProps {
  api: IHttpApi;
  /** Topic de eventos: warehouse consume de su cola y publica con outbox (ADR-11). */
  topic: ITopic;
}

export class WarehouseStack extends Stack {
  constructor(scope: Construct, id: string, props: WarehouseStackProps) {
    super(scope, id, props);
    const { api, topic } = props;

    // Todas reciben el topic: también la de lectura barre el outbox de paso.
    const consumeEvents = new ServiceFunction(this, "ConsumeEvents", {
      service: "warehouse",
      handler: "consume-events",
      topic,
    });
    const listInventory = new ServiceFunction(this, "ListInventory", {
      service: "warehouse",
      handler: "list-inventory",
      topic,
    });
    new OutboxSweep(this, "OutboxSweep", { service: "warehouse", topic });

    // Solo trabajo de DB por mensaje: sirven los valores por defecto (10 mensajes, 10 s).
    new ServiceQueue(this, "Events", {
      service: "warehouse",
      topic,
      events: ["ingredients.requested", "ingredients.purchased"],
      consumer: consumeEvents,
    });

    new HttpRoute(this, "ListInventoryRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/inventory", HttpMethod.GET),
      integration: new HttpLambdaIntegration("ListInventoryIntegration", listInventory),
    });
  }
}
