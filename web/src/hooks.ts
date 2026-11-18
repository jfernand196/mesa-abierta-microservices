import type { DashboardView } from "@alegra-free-lunch/shared/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import { browserEnv, startPolling } from "./lib/poller";

/** ADR-06: un solo GET /dashboard cada 2 s, en pausa mientras la pestaña no se ve. */
export const POLL_INTERVAL_MS = 2000;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Algo salió mal. Intenta de nuevo.";

export interface DashboardState {
  data?: DashboardView;
  /** Último error; los datos anteriores se siguen mostrando mientras se reintenta. */
  error?: string;
  /** Hora (ms) de la última consulta que salió bien. */
  updatedAt?: number;
}

export function useDashboard() {
  const [state, setState] = useState<DashboardState>({});
  const load = useRef(async () => {
    try {
      setState({ data: await api.dashboard(), updatedAt: Date.now() });
    } catch (error) {
      setState((prev) => ({ ...prev, error: errorMessage(error) }));
    }
  });

  useEffect(() => startPolling(load.current, POLL_INTERVAL_MS, browserEnv()), []);
  const refresh = useCallback(() => void load.current(), []);
  return { ...state, refresh };
}

export interface Resource<T> {
  data?: T;
  error?: string;
  loading: boolean;
}

/** Carga puntual (historiales y recetas): al montar. */
export function useResource<T>(loader: () => Promise<T>): Resource<T> {
  const [state, setState] = useState<Resource<T>>({ loading: true });
  const loaderRef = useRef(loader);

  useEffect(() => {
    let active = true;
    loaderRef.current().then(
      (data) => active && setState({ data, loading: false }),
      (error: unknown) =>
        active && setState((prev) => ({ ...prev, error: errorMessage(error), loading: false })),
    );
    return () => {
      active = false;
    };
  }, []);
  return state;
}

/** Hora actual en ms, actualizada cada `intervalMs`: para textos relativos ("hace 12 s"). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
