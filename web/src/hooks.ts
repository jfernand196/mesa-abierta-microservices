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
}

export function useDashboard() {
  const [state, setState] = useState<DashboardState>({});
  const load = useRef(async () => {
    try {
      setState({ data: await api.dashboard() });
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
  reload: () => void;
}

/** Carga puntual (historiales y recetas): al montar y cuando se pide recargar. */
export function useResource<T>(loader: () => Promise<T>): Resource<T> {
  const [state, setState] = useState<Omit<Resource<T>, "reload">>({ loading: true });
  const [version, setVersion] = useState(0);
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
  }, [version]);

  const reload = useCallback(() => {
    setState((prev) => ({ ...prev, loading: true }));
    setVersion((v) => v + 1);
  }, []);
  return { ...state, reload };
}
