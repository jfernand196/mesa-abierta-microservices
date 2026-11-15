/** Lo que necesita el poller del entorno; en el navegador, `document` y los timers globales. */
export interface PollerEnv {
  isHidden: () => boolean;
  onVisibilityChange: (listener: () => void) => () => void;
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
}

export const browserEnv = (): PollerEnv => ({
  isHidden: () => document.hidden,
  onVisibilityChange: (listener) => {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
});

/**
 * Polling de ADR-06: corre `task`, espera `intervalMs` desde que termina (nunca dos a la vez,
 * aunque la API tarde) y se pausa mientras la pestaña no se ve. Al volver a verse consulta de
 * inmediato. Devuelve la función que lo detiene.
 */
export function startPolling(
  task: () => Promise<void>,
  intervalMs: number,
  env: PollerEnv,
): () => void {
  let timer: number | undefined;
  let running = false;
  let stopped = false;

  const schedule = () => {
    if (!stopped && !env.isHidden()) timer = env.setTimeout(() => void tick(), intervalMs);
  };

  async function tick() {
    timer = undefined;
    if (stopped || running || env.isHidden()) return;
    running = true;
    try {
      await task();
    } finally {
      running = false;
      schedule();
    }
  }

  const unsubscribe = env.onVisibilityChange(() => {
    if (timer !== undefined) env.clearTimeout(timer);
    timer = undefined;
    if (!env.isHidden()) void tick();
  });

  void tick();
  return () => {
    stopped = true;
    if (timer !== undefined) env.clearTimeout(timer);
    unsubscribe();
  };
}
