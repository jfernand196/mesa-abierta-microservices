import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import pg from "pg";

export interface DbConfig {
  /** Host pooled de Neon (PgBouncer): las Lambdas nunca usan el host directo. */
  host: string;
  database: string;
  user: string;
  /** Nombre del parámetro SecureString de SSM con la contraseña del rol. */
  passwordParameter: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Falta la variable de entorno ${name}`);
  return value;
}

export function readDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const config = {
    host: required(env, "DB_HOST"),
    database: required(env, "DB_NAME"),
    user: required(env, "DB_USER"),
    passwordParameter: required(env, "DB_PASSWORD_PARAM"),
  };
  if (!config.host.includes("-pooler.")) {
    throw new Error("DB_HOST debe ser el host pooled de Neon (con -pooler)");
  }
  if (!config.passwordParameter.startsWith("/")) {
    throw new Error("DB_PASSWORD_PARAM debe ser un nombre de parámetro de SSM");
  }
  return config;
}

async function fetchPassword(ssm: SSMClient, name: string): Promise<string> {
  const { Parameter } = await ssm.send(
    new GetParameterCommand({ Name: name, WithDecryption: true }),
  );
  if (!Parameter?.Value) throw new Error(`El parámetro ${name} está vacío`);
  return Parameter.Value;
}

export function createPool(config: DbConfig, password: string): pg.Pool {
  const pool = new pg.Pool({
    host: config.host,
    port: 5432,
    database: config.database,
    user: config.user,
    password,
    // verify-full explícito: no depender del valor por defecto de sslmode, que cambia en pg v9.
    ssl: { rejectUnauthorized: true },
    // Una conexión por contenedor de Lambda; PgBouncer de Neon multiplexa del otro lado.
    max: 1,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 60_000,
  });
  // Neon o PgBouncer pueden cerrar una conexión ociosa mientras la Lambda está congelada:
  // sin este listener, el error de un cliente ocioso tumbaría el proceso.
  pool.on("error", (error) => {
    console.error(
      JSON.stringify({ level: "warn", msg: "idle db client error", error: error.message }),
    );
  });
  return pool;
}

let poolPromise: Promise<pg.Pool> | undefined;

/**
 * Pool compartido por todas las invocaciones del contenedor. La contraseña se lee de SSM
 * una vez por arranque en frío; si falla, el siguiente intento vuelve a pedirla.
 */
export function getPool(
  config: DbConfig = readDbConfig(),
  ssm: SSMClient = new SSMClient({}),
): Promise<pg.Pool> {
  poolPromise ??= fetchPassword(ssm, config.passwordParameter)
    .then((password) => createPool(config, password))
    .catch((error: unknown) => {
      poolPromise = undefined;
      throw error;
    });
  return poolPromise;
}
