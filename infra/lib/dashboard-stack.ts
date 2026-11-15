import { Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { ServiceFunction } from "./service-function";
import { ServiceQueue } from "./service-queue";

export interface DashboardStackProps extends StackProps {
  api: IHttpApi;
  /** Topic de eventos: dashboard solo consume (ADR-10), no publica ni tiene outbox. */
  topic: ITopic;
}

export class DashboardStack extends Stack {
  constructor(scope: Construct, id: string, props: DashboardStackProps) {
    super(scope, id, props);
    const { api, topic } = props;

    // Sin topic en las Lambdas: no publican, así que no necesitan sns:Publish ni barrido.
    const consumeEvents = new ServiceFunction(this, "ConsumeEvents", {
      service: "dashboard",
      handler: "consume-events",
    });
    const getDashboard = new ServiceFunction(this, "GetDashboard", {
      service: "dashboard",
      handler: "get-dashboard",
    });
    // Resumen por rango para la tool get_orders_summary del agente (ADR-14).
    const getOrdersSummary = new ServiceFunction(this, "GetOrdersSummary", {
      service: "dashboard",
      handler: "get-orders-summary",
    });

    // Solo trabajo de DB por mensaje: sirven los valores por defecto (10 mensajes, 10 s, 2 a la vez).
    new ServiceQueue(this, "Events", {
      service: "dashboard",
      topic,
      events: [
        "order.created",
        "order.recipe_assigned",
        "order.preparing",
        "order.delivered",
        "ingredients.reserved",
        "ingredients.missing",
        "ingredients.purchased",
      ],
      consumer: consumeEvents,
    });

    new HttpRoute(this, "GetDashboardRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/dashboard", HttpMethod.GET),
      integration: new HttpLambdaIntegration("GetDashboardIntegration", getDashboard),
    });
    new HttpRoute(this, "GetOrdersSummaryRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/dashboard/orders/summary", HttpMethod.GET),
      integration: new HttpLambdaIntegration("GetOrdersSummaryIntegration", getOrdersSummary),
    });
  }
}
