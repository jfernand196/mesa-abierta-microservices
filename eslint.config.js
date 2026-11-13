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

  // Señales de código difícil de leer: avisan, no bloquean.
  {
    rules: {
      complexity: ["warn", 10],
      "max-params": ["warn", 4],
      "max-lines-per-function": ["warn", { max: 60, skipBlankLines: true, skipComments: true }],
    },
  },

  // Capas: el dominio son reglas puras, sin base de datos, AWS ni infraestructura del servicio.
  {
    files: ["services/*/src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "pg",
                "pg/*",
                "@aws-sdk/*",
                "**/infra",
                "**/infra/*",
                "**/handlers",
                "**/handlers/*",
              ],
              message:
                "El dominio no depende de pg, AWS, infra ni handlers (CLAUDE.md: src/domain son reglas puras).",
            },
          ],
        },
      ],
    },
  },

  // Archivos JS (scripts, configs) no están en el tsconfig: sin reglas de tipos.
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
);
