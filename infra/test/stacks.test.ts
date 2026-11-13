import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { ApiStack } from "../lib/api-stack";
import { dbConfig } from "../lib/config";
import { OrdersStack } from "../lib/orders-stack";

let api: Template;
let orders: Template;

beforeAll(() => {
  const app = new App();
  const env = { account: "123456789012", region: "us-east-1" };
  const apiStack = new ApiStack(app, "Api", { env });
  const ordersStack = new OrdersStack(app, "Orders", {
    env,
    api: apiStack.api,
    db: {
      pooledHostParameter: dbConfig.pooledHostParameter,
      database: dbConfig.database,
      passwordParameter: dbConfig.passwordParameter("orders"),
    },
  });
  api = Template.fromStack(apiStack);
  orders = Template.fromStack(ordersStack);
}, 60_000);

describe("ApiStack", () => {
  it("crea una HTTP API con throttling en el stage $default", () => {
    api.resourceCountIs("AWS::ApiGatewayV2::Api", 1);
    api.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      StageName: "$default",
      AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 50 },
    });
  });
});

describe("OrdersStack", () => {
  it("crea la Lambda en ARM con Node 24 y el rol orders_service", () => {
    orders.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs24.x",
      Architectures: ["arm64"],
      Environment: {
        Variables: Match.objectLike({
          DB_USER: "orders_service",
          DB_NAME: "neondb",
          DB_PASSWORD_PARAM: "/alegra-free-lunch/db/orders-password",
        }),
      },
    });
  });

  it("no pone la contraseña ni la URL directa en el template", () => {
    const json = JSON.stringify(orders.toJSON());
    expect(json).not.toContain("direct-url");
    expect(json).not.toMatch(/PASSWORD"\s*:\s*"/);
  });

  it("solo permite leer el parámetro de la contraseña de orders", () => {
    const policies = Object.values(orders.findResources("AWS::IAM::Policy"));
    expect(policies).toHaveLength(1);
    const statements = JSON.stringify(policies[0]);

    expect(statements).toContain(":parameter/alegra-free-lunch/db/orders-password");
    expect(statements).not.toMatch(/kitchen|warehouse|market|direct-url/);
  });

  it("solo concede ssm:GetParameter, sin historial ni listados", () => {
    const actions = Object.values(orders.findResources("AWS::IAM::Policy")).flatMap((policy) =>
      (
        policy as { Properties: { PolicyDocument: { Statement: { Action: string | string[] }[] } } }
      ).Properties.PolicyDocument.Statement.flatMap((s) => s.Action),
    );

    expect(actions.filter((a) => a.startsWith("ssm:"))).toEqual(["ssm:GetParameter"]);
    for (const forbidden of [
      "ssm:GetParameterHistory",
      "ssm:GetParameters",
      "ssm:DescribeParameters",
    ]) {
      expect(actions).not.toContain(forbidden);
    }
  });

  it("expone GET /orders", () => {
    orders.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /orders" });
  });
});
