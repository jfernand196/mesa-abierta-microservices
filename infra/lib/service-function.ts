import path from "node:path";
import { Duration, RemovalPolicy } from "aws-cdk-lib";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Architecture, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import { StringParameter } from "aws-cdk-lib/aws-ssm";
import type { Construct } from "constructs";
import type { ServiceName } from "@alegra-free-lunch/shared";
import { dbConfig } from "./config";

const repoRoot = path.resolve(import.meta.dirname, "../..");

export interface ServiceFunctionProps {
  service: ServiceName;
  /** Archivo en services/<service>/src/handlers/, sin extensión. */
  handler: string;
  /**
   * Topic de eventos si el servicio publica (outbox, ADR-11): agrega EVENTS_TOPIC_ARN y
   * sns:Publish sobre ese topic. Toda Lambda del servicio lo necesita, porque todas barren.
   */
  topic?: ITopic;
  /** Por defecto 10 s (trabajo solo de DB). Solo market lo cambia: compra en la plaza (ADR-11). */
  timeout?: Duration;
}

/**
 * Lambda de un servicio con la configuración común: Node 24 en ARM, logs de una semana y
 * acceso a PostgreSQL por el host pooled de Neon con el rol `<service>_service`.
 * Extiende NodejsFunction (en vez de envolverla) para conservar los IDs lógicos.
 */
export class ServiceFunction extends NodejsFunction {
  constructor(
    scope: Construct,
    id: string,
    { service, handler, topic, timeout = Duration.seconds(10) }: ServiceFunctionProps,
  ) {
    const passwordParameter = dbConfig.passwordParameter(service);

    super(scope, id, {
      entry: path.join(repoRoot, `services/${service}/src/handlers/${handler}.ts`),
      projectRoot: repoRoot,
      depsLockFilePath: path.join(repoRoot, "package-lock.json"),
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: 256,
      timeout,
      logGroup: new LogGroup(scope, `${id}Logs`, {
        retention: RetentionDays.ONE_WEEK,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      environment: {
        // Se resuelve en CloudFormation al desplegar; el valor no queda en el template.
        DB_HOST: StringParameter.valueForStringParameter(scope, dbConfig.pooledHostParameter),
        DB_NAME: dbConfig.database,
        DB_USER: `${service}_service`,
        // Solo el nombre: la Lambda lee la contraseña de SSM en el arranque en frío.
        DB_PASSWORD_PARAM: passwordParameter,
        ...(topic ? { EVENTS_TOPIC_ARN: topic.topicArn } : {}),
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
    const password = StringParameter.fromSecureStringParameterAttributes(this, "DbPassword", {
      parameterName: passwordParameter,
    });
    this.addToRolePolicy(
      new PolicyStatement({ actions: ["ssm:GetParameter"], resources: [password.parameterArn] }),
    );
    // Solo sns:Publish sobre este topic (PublishBatch se autoriza con sns:Publish).
    topic?.grantPublish(this);
  }
}
