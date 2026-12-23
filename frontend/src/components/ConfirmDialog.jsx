import { useEffect, useId, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";

export default function ConfirmDialog({
  open,
  title,
  description,
  affectedCount,
  affectedLabel = "record",
  confirmLabel = "Confirm Delete",
  busyLabel = "Deleting…",
  cancelLabel = "Cancel",
  busy = false,
  danger = true,
  requirePhrase = "",
  onCancel,
  onConfirm,
}) {
  const titleId = useId();
  const phraseId = useId();
  const [typedPhrase, setTypedPhrase] = useState("");

  useEffect(() => {
    if (!open) {
      setTypedPhrase("");
      return;
    }
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !busy) {
        onCancel?.();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const phraseSatisfied = !requirePhrase || typedPhrase.trim().toUpperCase() === requirePhrase.toUpperCase();
  const noun = affectedCount === 1 ? affectedLabel : `${affectedLabel}s`;

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel?.();
      }}
    >
      <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className={`dialog-icon${danger ? " is-danger" : ""}`}>
          {danger ? <Trash2 size={20} /> : <AlertTriangle size={20} />}
        </div>
        <h2 id={titleId}>{title}</h2>
        {typeof affectedCount === "number" && (
          <div className="dialog-affected-pill">
            This operation will affect <strong>{affectedCount.toLocaleString()}</strong> {noun}.
          </div>
        )}
        <p>{description}</p>
        {requirePhrase && (
          <label className="confirm-phrase-field" htmlFor={phraseId}>
            <span>
              Type <code>{requirePhrase}</code> to confirm
            </span>
            <input
              id={phraseId}
              type="text"
              autoComplete="off"
              disabled={busy}
              value={typedPhrase}
              onChange={(event) => setTypedPhrase(event.target.value)}
              placeholder={requirePhrase}
            />
          </label>
        )}
        <div className="dialog-actions">
          <button className="button ghost" type="button" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            className={`button ${danger ? "danger-solid" : "primary"}`}
            type="button"
            disabled={busy || !phraseSatisfied}
            onClick={onConfirm}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
