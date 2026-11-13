// scripts/check-lockfile.mjs
// Uso: npm run lockfile:check
// Verifica que toda dependencia declarada en package-lock.json tenga su propia entrada,
// sin importar la plataforma. npm en Windows poda dependencias de paquetes opcionales de
// otra plataforma (p. ej. @emnapi/* de @rolldown/binding-wasm32-wasi) y luego `npm ci`
// en Linux falla con "Missing: X from lock file". Simular Linux con `npm ci --os=linux`
// desde Windows no lo detecta, así que la verificación se hace sobre el lockfile.
import { readFileSync } from "node:fs";

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const packages = lock.packages ?? {};

// Resuelve `name` desde `from` como lo hace Node: sube por los node_modules anidados.
function resolve(from, name) {
  let dir = from;
  for (;;) {
    const candidate = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`;
    if (candidate in packages) return candidate;
    if (!dir) return null;
    // node_modules/a/node_modules/b → node_modules/a; node_modules/a o packages/x → raíz.
    const idx = dir.lastIndexOf("/node_modules/");
    dir = idx === -1 ? "" : dir.slice(0, idx);
  }
}

const missing = [];
for (const [path, pkg] of Object.entries(packages)) {
  if (pkg.link) continue;
  const optionalPeers = pkg.peerDependenciesMeta ?? {};
  const deps = {
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
    ...Object.fromEntries(
      Object.entries(pkg.peerDependencies ?? {}).filter(([name]) => !optionalPeers[name]?.optional),
    ),
  };
  for (const [name, range] of Object.entries(deps)) {
    if (!resolve(path, name)) missing.push(`${name}@${range} (requerido por ${path || "raíz"})`);
  }
}

if (missing.length > 0) {
  console.error(`package-lock.json incompleto: faltan ${missing.length} entradas`);
  for (const m of missing) console.error(`  - ${m}`);
  console.error(
    "Regenera el lockfile: borra node_modules y package-lock.json, y corre npm install.",
  );
  process.exit(1);
}
console.log(`package-lock.json completo (${Object.keys(packages).length} entradas).`);
