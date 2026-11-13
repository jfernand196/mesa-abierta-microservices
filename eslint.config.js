import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["**/dist/", "**/cdk.out/", "**/coverage/"]),

  js.configs.recommended,

  // Reglas con información de tipos: detectan promesas sin await, que en una Lambda
  // significan trabajo (publicar en SNS, escribir en la DB) que puede no terminar.
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Archivos JS (scripts, configs) no están en el tsconfig: sin reglas de tipos.
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
);
