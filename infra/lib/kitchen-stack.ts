import { Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { OutboxSweep } from "./outbox-sweep";
import { ServiceFunction } from "./service-function";
import { ServiceQueue } from "./service-queue";

export interface KitchenStackProps extends StackProps {
  api: IHttpApi;
  /** Topic de eventos: kitchen consume de su cola y publica con outbox (ADR-11). */
  topic: ITopic;
}

export class KitchenStack extends Stack {
  constructor(scope: Construct, id: string, props: KitchenStackProps) {
    super(scope, id, props);
    const { api, topic } = props;

    // Todas reciben el topic: también la de lectura barre el outbox de paso.
    const consumeEvents = new ServiceFunction(this, "ConsumeEvents", {
      service: "kitchen",
      handler: "consume-events",
      topic,
    });
    const listRecipes = new ServiceFunction(this, "ListRecipes", {
      service: "kitchen",
      handler: "list-recipes",
      topic,
    });
    new OutboxSweep(this, "OutboxSweep", { service: "kitchen", topic });

    // Solo trabajo de DB por mensaje: sirven los valores por defecto (10 mensajes, 10 s).
    new ServiceQueue(this, "Events", {
      service: "kitchen",
      topic,
      events: ["order.created", "ingredients.reserved"],
      consumer: consumeEvents,
    });

    new HttpRoute(this, "ListRecipesRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/recipes", HttpMethod.GET),
      integration: new HttpLambdaIntegration("ListRecipesIntegration", listRecipes),
    });
  }
}
