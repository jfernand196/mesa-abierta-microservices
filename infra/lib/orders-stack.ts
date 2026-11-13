import path from "node:path";
import { Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Architecture, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { StringParameter } from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";

const repoRoot = path.resolve(import.meta.dirname, "../..");

export interface OrdersStackProps extends StackProps {
  api: IHttpApi;
  db: {
    /** Parámetro String de SSM con el host pooled de Neon (no es secreto, pero no va en el repo). */
    pooledHostParameter: string;
    database: string;
    /** Parámetro SecureString con la contraseña de orders_service. */
    passwordParameter: string;
  };
}

export class OrdersStack extends Stack {
  constructor(scope: Construct, id: string, props: OrdersStackProps) {
    super(scope, id, props);

    const logGroup = new LogGroup(this, "ListOrdersLogs", {
      retention: RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const listOrders = new NodejsFunction(this, "ListOrders", {
      entry: path.join(repoRoot, "services/orders/src/handlers/list-orders.ts"),
      projectRoot: repoRoot,
      depsLockFilePath: path.join(repoRoot, "package-lock.json"),
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(10),
      logGroup,
      environment: {
        // Se resuelve en CloudFormation al desplegar; el valor no queda en el template.
        DB_HOST: StringParameter.valueForStringParameter(this, props.db.pooledHostParameter),
        DB_NAME: props.db.database,
        DB_USER: "orders_service",
        // Solo el nombre: la Lambda lee la contraseña de SSM en el arranque en frío.
        DB_PASSWORD_PARAM: props.db.passwordParameter,
      },
      bundling: {
        minify: true,
        sourceMap: true,
        // El SDK v3 ya viene en el runtime; pg-native es opcional y no se usa.
        externalModules: ["@aws-sdk/*", "pg-native"],
      },
    });

    // Política explícita en vez de grantRead: grantRead también da GetParameterHistory
    // (expone contraseñas anteriores), GetParameters y DescribeParameters, que no se usan.
    const password = StringParameter.fromSecureStringParameterAttributes(this, "OrdersDbPassword", {
      parameterName: props.db.passwordParameter,
    });
    listOrders.addToRolePolicy(
      new PolicyStatement({ actions: ["ssm:GetParameter"], resources: [password.parameterArn] }),
    );

    // La ruta vive en este stack: OrdersStack depende de ApiStack y no al revés.
    new HttpRoute(this, "ListOrdersRoute", {
      httpApi: props.api,
      routeKey: HttpRouteKey.with("/orders", HttpMethod.GET),
      integration: new HttpLambdaIntegration("ListOrdersIntegration", listOrders),
    });
  }
}
