import { useEffect, useState } from "react";
import { liveStatus } from "../lib/live";
import { cn } from "../lib/utils";

interface LiveIndicatorProps {
  updatedAt?: number | undefined;
  error?: string | undefined;
}

/** Junto al título: punto verde y "Actualizado hace N s"; gris si falla el polling (ADR-06). */
export function LiveIndicator({ updatedAt, error }: LiveIndicatorProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const { online, text } = liveStatus({ updatedAt, error }, now);
  return (
    <p className="flex items-center gap-1.5 text-xs text-gray-600 tabular-nums">
      <span
        className={cn("size-2 rounded-full", online ? "bg-ok-600" : "bg-gray-300")}
        aria-hidden="true"
      />
      {text}
    </p>
  );
}
