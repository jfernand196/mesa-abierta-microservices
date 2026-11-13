import { Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { Construct } from "constructs";
import { ServiceFunction } from "./service-function";

export interface OrdersStackProps extends StackProps {
  api: IHttpApi;
}

export class OrdersStack extends Stack {
  constructor(scope: Construct, id: string, props: OrdersStackProps) {
    super(scope, id, props);

    const listOrders = new ServiceFunction(this, "ListOrders", {
      service: "orders",
      handler: "list-orders",
    });

    // La ruta vive en este stack: OrdersStack depende de ApiStack y no al revés.
    new HttpRoute(this, "ListOrdersRoute", {
      httpApi: props.api,
      routeKey: HttpRouteKey.with("/orders", HttpMethod.GET),
      integration: new HttpLambdaIntegration("ListOrdersIntegration", listOrders),
    });
  }
}
