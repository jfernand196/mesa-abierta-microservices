/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL base de la API, fijada en el build (`npm run build:web`). */
  readonly VITE_API_URL?: string;
}
