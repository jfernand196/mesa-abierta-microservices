import { CfnOutput, Stack, type StackProps } from "aws-cdk-lib";
import { HttpApi, HttpStage } from "aws-cdk-lib/aws-apigatewayv2";
import type { Construct } from "constructs";

/**
 * API HTTP compartida por todos los servicios. Cada stack de servicio agrega sus rutas,
 * así ninguno depende de otro y este stack no conoce a los servicios.
 */
export class ApiStack extends Stack {
  readonly api: HttpApi;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    this.api = new HttpApi(this, "HttpApi", {
      apiName: "alegra-free-lunch",
      // El stage $default se crea a mano para poder ponerle throttling.
      createDefaultStage: false,
    });

    const stage = new HttpStage(this, "DefaultStage", {
      httpApi: this.api,
      stageName: "$default",
      autoDeploy: true,
      // Protege el botón de pedidos y el endpoint de IA (PLANNING §8). Se ajusta en la prueba de carga.
      throttle: { rateLimit: 20, burstLimit: 50 },
    });

    new CfnOutput(this, "ApiUrl", { value: stage.url });
  }
}
