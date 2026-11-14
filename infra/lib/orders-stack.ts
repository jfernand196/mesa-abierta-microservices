import { Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { OutboxSweep } from "./outbox-sweep";
import { ServiceFunction } from "./service-function";

export interface OrdersStackProps extends StackProps {
  api: IHttpApi;
  /** Topic de eventos: orders publica order.created con outbox (ADR-11). */
  topic: ITopic;
}

export class OrdersStack extends Stack {
  constructor(scope: Construct, id: string, props: OrdersStackProps) {
    super(scope, id, props);
    const { api, topic } = props;

    // Todas reciben el topic: también las de lectura barren el outbox de paso.
    const listOrders = new ServiceFunction(this, "ListOrders", {
      service: "orders",
      handler: "list-orders",
      topic,
    });
    const createOrders = new ServiceFunction(this, "CreateOrders", {
      service: "orders",
      handler: "create-orders",
      topic,
    });
    new OutboxSweep(this, "OutboxSweep", { service: "orders", topic });

    // Las rutas viven en este stack: OrdersStack depende de ApiStack y no al revés.
    new HttpRoute(this, "ListOrdersRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/orders", HttpMethod.GET),
      integration: new HttpLambdaIntegration("ListOrdersIntegration", listOrders),
    });
    new HttpRoute(this, "CreateOrdersRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/orders", HttpMethod.POST),
      integration: new HttpLambdaIntegration("CreateOrdersIntegration", createOrders),
    });
  }
}
