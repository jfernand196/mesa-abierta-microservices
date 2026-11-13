// Lee y valida la URL directa de Neon (sin pooler) desde DATABASE_URL_DIRECT.
// Las migraciones y el cambio de contraseñas no pasan por PgBouncer: DDL y
// ALTER ROLE necesitan una sesión real, no el modo transacción del pooler.
export const DIRECT_URL_ENV = "DATABASE_URL_DIRECT";

export function readDirectDbUrl() {
  const raw = process.env[DIRECT_URL_ENV];
  if (!raw) {
    throw new Error(`Falta ${DIRECT_URL_ENV}. Defínela solo en la terminal, nunca en archivos.`);
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${DIRECT_URL_ENV} no es una URL válida.`);
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(`${DIRECT_URL_ENV} debe empezar por postgres:// o postgresql://.`);
  }
  if (url.hostname.includes("-pooler")) {
    throw new Error(`${DIRECT_URL_ENV} apunta al pooler; usa el host directo (sin -pooler).`);
  }
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode !== "require" && sslmode !== "verify-full") {
    throw new Error(`${DIRECT_URL_ENV} debe incluir sslmode=require o sslmode=verify-full.`);
  }

  // Para mostrar en consola sin exponer credenciales.
  const target = `${url.username}@${url.hostname}${url.pathname}`;
  return { url: raw, target };
}
