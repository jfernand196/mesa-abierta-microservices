import { errorResponse, jsonResponse, logger } from "@alegra-free-lunch/shared";
import { readRuntime, withSweep } from "@alegra-free-lunch/shared/aws";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import type { Recipe } from "../domain/recipe";
import { listRecipes } from "../infra/recipe-repository";

export interface ListRecipesDeps {
  listRecipes: () => Promise<Recipe[]>;
}

export function createListRecipesHandler(deps: ListRecipesDeps) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    try {
      const recipes = await deps.listRecipes();
      return jsonResponse(200, { recipes });
    } catch (error) {
      logger.error("list recipes failed", { requestId: event.requestContext.requestId, error });
      return errorResponse("INTERNAL_ERROR", "No se pudieron listar las recetas");
    }
  };
}

const runtime = readRuntime("kitchen");

// withSweep: toda Lambda del servicio barre su outbox de paso (ADR-11).
export const handler = withSweep(
  runtime,
  createListRecipesHandler({
    listRecipes: async () => listRecipes(await runtime.pool()),
  }),
);
