/**
 * Throttling de `POST /ai/ask` (PLANNING §8): ventanas fijas de un minuto, por IP y global. El
 * global acota el gasto en la API de Claude aunque las llamadas vengan de muchas IP.
 */
export const RATE_LIMITS = { perIpPerMinute: 10, globalPerMinute: 60 } as const;

export interface RateCounter {
  key: string;
  limit: number;
  /** Fin de la ventana más un margen, en segundos epoch: el TTL borra el contador. */
  expiresAt: number;
}

export function rateCounters(sourceIp: string, now: Date): RateCounter[] {
  const minute = Math.floor(now.getTime() / 60_000);
  const expiresAt = (minute + 2) * 60;
  return [
    { key: `rate#ip#${sourceIp}#${minute}`, limit: RATE_LIMITS.perIpPerMinute, expiresAt },
    { key: `rate#global#${minute}`, limit: RATE_LIMITS.globalPerMinute, expiresAt },
  ];
}
