import { Inbox } from "lucide-react";
import { Button } from "./ui/button";

interface EmptyStateProps {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** Estado vacío con un mensaje amable y una acción concreta (PLANNING §6). */
export function EmptyState({ message, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <Inbox className="size-8 text-gray-300" aria-hidden="true" />
      <p className="max-w-sm text-sm text-balance text-gray-600">{message}</p>
      {actionLabel && onAction && <Button onClick={onAction}>{actionLabel}</Button>}
    </div>
  );
}
