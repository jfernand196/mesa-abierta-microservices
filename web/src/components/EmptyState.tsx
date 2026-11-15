interface EmptyStateProps {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** Estado vacío con una acción concreta (PLANNING §6). */
export function EmptyState({ message, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="empty">
      <p>{message}</p>
      {actionLabel && onAction && (
        <button type="button" className="button secondary" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}
