export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  /** Logger que agrega `fields` a cada línea (p. ej. `requestId`, `correlationId`). */
  child(fields: LogFields): Logger;
}

// stdout directo y no console.*: en Lambda, console antepone "timestamp requestId LEVEL" a la
// línea y CloudWatch Logs Insights deja de reconocer el JSON.
const writeStdout = (line: string): void => {
  process.stdout.write(line + "\n");
};

// JSON.stringify(error) da {}: se conservan nombre, mensaje y stack.
function serialize(_key: string, value: unknown): unknown {
  return value instanceof Error
    ? { name: value.name, message: value.message, stack: value.stack }
    : value;
}

/** Logs JSON estructurados, una línea por evento (PLANNING §9). */
export function createLogger(base: LogFields = {}, write = writeStdout): Logger {
  const log = (level: LogLevel, msg: string, fields?: LogFields) => {
    // Al final: ningún campo de base o fields sobrescribe level, time ni msg.
    const entry = { ...base, ...fields, level, time: new Date().toISOString(), msg };
    write(JSON.stringify(entry, serialize));
  };
  return {
    info: (msg, fields) => log("info", msg, fields),
    warn: (msg, fields) => log("warn", msg, fields),
    error: (msg, fields) => log("error", msg, fields),
    child: (fields) => createLogger({ ...base, ...fields }, write),
  };
}

export const logger = createLogger();
