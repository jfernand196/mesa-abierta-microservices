import Anthropic from "@anthropic-ai/sdk";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { CreateMessage } from "../domain/agent";

let client: Promise<Anthropic> | undefined;

/** La API key vive en SSM (SecureString); se lee una vez por arranque en frío. */
async function createClient(parameterName: string): Promise<Anthropic> {
  const { Parameter } = await new SSMClient({}).send(
    new GetParameterCommand({ Name: parameterName, WithDecryption: true }),
  );
  if (!Parameter?.Value) throw new Error(`El parámetro ${parameterName} está vacío`);
  // Un reintento: el deadline del agente no deja margen para más.
  return new Anthropic({ apiKey: Parameter.Value, maxRetries: 1 });
}

export function claudeMessages(parameterName: string): CreateMessage {
  return async (params, { timeout }) => {
    client ??= createClient(parameterName).catch((error: unknown) => {
      client = undefined;
      throw error;
    });
    return (await client).beta.messages.create(params, { timeout });
  };
}
