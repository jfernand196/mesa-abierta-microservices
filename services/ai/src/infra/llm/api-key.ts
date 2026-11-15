import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

/**
 * Lee una API key de SSM (SecureString) una vez por arranque en frío. Si falla, la siguiente
 * invocación lo vuelve a intentar.
 */
export function cachedApiKey(parameterName: string): () => Promise<string> {
  let key: Promise<string> | undefined;
  const load = async () => {
    const { Parameter } = await new SSMClient({}).send(
      new GetParameterCommand({ Name: parameterName, WithDecryption: true }),
    );
    if (!Parameter?.Value) throw new Error(`El parámetro ${parameterName} está vacío`);
    return Parameter.Value;
  };
  return () => {
    key ??= load().catch((error: unknown) => {
      key = undefined;
      throw error;
    });
    return key;
  };
}
