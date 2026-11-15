import fs from "node:fs";
import path from "node:path";
import { CfnOutput, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import {
  Distribution,
  PriceClass,
  ResponseHeadersPolicy,
  ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import { S3BucketOrigin } from "aws-cdk-lib/aws-cloudfront-origins";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, CacheControl, Source } from "aws-cdk-lib/aws-s3-deployment";
import type { Construct } from "constructs";

export interface WebStackProps extends StackProps {
  /** Carpeta con el build de `web/` (`npm run build:web`). */
  distPath: string;
}

/**
 * Dashboard del gerente (PLANNING §6): bucket privado servido solo por CloudFront (OAC), con
 * HTTPS obligatorio y cabeceras de seguridad. La URL de la API ya va dentro del build, así que
 * este stack no depende de ApiStack; al revés, ApiStack usa este dominio para el CORS.
 */
export class WebStack extends Stack {
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);
    const { distPath } = props;
    if (!fs.existsSync(path.join(distPath, "index.html"))) {
      throw new Error(`No hay build del dashboard en ${distPath}: corre \`npm run build:web\``);
    }

    const bucket = new Bucket(this, "Site", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Solo contiene el build, que se regenera: se puede borrar con el stack.
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    this.distribution = new Distribution(this, "Cdn", {
      comment: "Mesa Abierta: dashboard del gerente",
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: ResponseHeadersPolicy.SECURITY_HEADERS,
      },
      // Solo Norteamérica y Europa: incluye Colombia vía los POP de Miami y es lo más barato.
      priceClass: PriceClass.PRICE_CLASS_100,
    });

    // Los assets llevan hash en el nombre: caché de un año. index.html nunca se cachea, así un
    // despliegue nuevo se ve de inmediato sin invalidar todo. prune: false en ambos para que uno
    // no borre lo que sube el otro (los assets viejos son pocos KB).
    new BucketDeployment(this, "Assets", {
      destinationBucket: bucket,
      sources: [Source.asset(distPath, { exclude: ["index.html"] })],
      cacheControl: [CacheControl.fromString("public, max-age=31536000, immutable")],
      prune: false,
    });
    new BucketDeployment(this, "Index", {
      destinationBucket: bucket,
      sources: [Source.asset(distPath, { exclude: ["*", "!index.html"] })],
      cacheControl: [CacheControl.noCache()],
      prune: false,
      distribution: this.distribution,
      distributionPaths: ["/index.html"],
    });

    new CfnOutput(this, "WebUrl", {
      value: `https://${this.distribution.distributionDomainName}`,
    });
  }
}
