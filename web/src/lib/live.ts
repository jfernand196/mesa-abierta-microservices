export interface LiveStatus {
  online: boolean;
  text: string;
}

/** Texto del indicador "en vivo": segundos desde la última consulta buena, o sin conexión. */
export function liveStatus(
  { updatedAt, error }: { updatedAt?: number | undefined; error?: string | undefined },
  now: number,
): LiveStatus {
  if (error) return { online: false, text: "Sin conexión, reintentando..." };
  if (updatedAt === undefined) return { online: false, text: "Conectando…" };
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  return { online: true, text: `Actualizado hace ${seconds} s` };
}
