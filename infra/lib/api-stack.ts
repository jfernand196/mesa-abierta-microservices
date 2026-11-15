import { CfnOutput, Duration, Stack, type StackProps } from "aws-cdk-lib";
import { CorsHttpMethod, HttpApi, HttpStage } from "aws-cdk-lib/aws-apigatewayv2";
import type { Construct } from "constructs";

/**
 * API HTTP compartida por todos los servicios. Cada stack de servicio agrega sus rutas,
 * así ninguno depende de otro y este stack no conoce a los servicios.
 */
export interface ApiStackProps extends StackProps {
  /** Orígenes que pueden llamar a la API desde el navegador: el dominio de CloudFront del dashboard. */
  allowedOrigins: string[];
}

export class ApiStack extends Stack {
  readonly api: HttpApi;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    this.api = new HttpApi(this, "HttpApi", {
      apiName: "alegra-free-lunch",
      // El stage $default se crea a mano para poder ponerle throttling.
      createDefaultStage: false,
      // Solo el dashboard en CloudFront llama a la API desde el navegador. En desarrollo, Vite
      // reenvía /api con su proxy (web/vite.config.ts), así que localhost no necesita CORS.
      corsPreflight: {
        allowOrigins: props.allowedOrigins,
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
        allowHeaders: ["content-type"],
        maxAge: Duration.days(1),
      },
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
