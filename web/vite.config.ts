import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * La URL de la API llega en el build por `VITE_API_URL` (la escribe `npm run build:web` desde
 * la salida de CloudFormation). En desarrollo, `npm run dev -w web` con `API_PROXY_TARGET`
 * reenvía `/api` a la API: el CORS solo admite el dominio de CloudFront.
 */
export default defineConfig(({ command }) => {
  if (command === "build" && !process.env.VITE_API_URL) {
    throw new Error("Falta VITE_API_URL: usa `npm run build:web`, que la lee de FreeLunchApi");
  }
  const target = process.env.API_PROXY_TARGET;
  return {
    plugins: [react(), tailwindcss()],
    server: target
      ? {
          proxy: {
            "/api": { target, changeOrigin: true, rewrite: (path) => path.replace(/^\/api/, "") },
          },
        }
      : {},
  };
});
