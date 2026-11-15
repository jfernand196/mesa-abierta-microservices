// scripts/build-web.mjs
// Uso: npm run build:web
// Compila el dashboard con la URL de la API desplegada: la lee de la salida ApiUrl del stack
// FreeLunchApi (AWS CLI con la sesión de la terminal) y la pasa a Vite como VITE_API_URL.
import { execFileSync } from "node:child_process";

const STACK = "FreeLunchApi";
const REGION = "us-east-1";

let apiUrl = process.env.VITE_API_URL;
if (!apiUrl) {
  try {
    apiUrl = execFileSync(
      "aws",
      [
        "cloudformation",
        "describe-stacks",
        "--region",
        REGION,
        "--stack-name",
        STACK,
        "--query",
        "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue",
        "--output",
        "text",
      ],
      { encoding: "utf8", shell: process.platform === "win32" },
    ).trim();
  } catch {
    console.error(`No se pudo leer ApiUrl de ${STACK}. ¿Corriste aws login?`);
    process.exit(1);
  }
}
if (!apiUrl.startsWith("https://")) {
  console.error(`ApiUrl inválida: "${apiUrl}"`);
  process.exit(1);
}

console.log(`VITE_API_URL=${apiUrl}`);
execFileSync("npm", ["run", "build", "-w", "web"], {
  stdio: "inherit",
  env: { ...process.env, VITE_API_URL: apiUrl },
  shell: process.platform === "win32",
});
