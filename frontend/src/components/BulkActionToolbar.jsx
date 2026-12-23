import { Download, Trash2, X } from "lucide-react";

export default function BulkActionToolbar({
  selectedCount,
  recordLabel = "record",
  onDeleteSelected,
  deleteLabel = "Delete Selected",
  deleteDisabled = false,
  onExportSelected,
  exportLabel = "Export Selected",
  onClear,
  busy = false,
  warning = "",
  extraActions = null,
}) {
  if (!selectedCount) return null;

  const noun = selectedCount === 1 ? recordLabel : `${recordLabel}s`;

  return (
    <div
      className="bulk-action-bar"
      role="region"
      aria-label={`Bulk actions for ${selectedCount} selected ${noun}`}
    >
      <div className="bulk-action-summary">
        <strong>{selectedCount.toLocaleString()}</strong>
        <span>{noun} selected</span>
        {warning && <span className="bulk-limit-warning">{warning}</span>}
      </div>
      <div className="bulk-action-buttons">
        {extraActions}
        {onExportSelected && (
          <button
            className="button ghost compact"
            type="button"
            disabled={busy}
            onClick={onExportSelected}
          >
            <Download size={14} />
            {exportLabel}
          </button>
        )}
        {onDeleteSelected && (
          <button
            className="button danger-outline compact"
            type="button"
            disabled={busy || deleteDisabled}
            onClick={onDeleteSelected}
          >
            <Trash2 size={14} />
            {deleteLabel}
          </button>
        )}
        <button
          className="button ghost compact"
          type="button"
          disabled={busy}
          onClick={onClear}
        >
          <X size={14} />
          Clear Selection
        </button>
      </div>
    </div>
  );
}
