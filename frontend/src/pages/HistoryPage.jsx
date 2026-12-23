import { useEffect, useRef, useState } from "react";
import { Clock3, Lock, Search, Trash2, UploadCloud, X } from "lucide-react";
import { Link } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import AdminDeleteNotice from "../components/AdminDeleteNotice";
import BulkActionToolbar from "../components/BulkActionToolbar";
import ConfirmDialog from "../components/ConfirmDialog";
import PageTitle from "../components/PageTitle";
import RecordTablePagination from "../components/RecordTablePagination";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import useRecordSelection from "../hooks/useRecordSelection";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";
import { notifyDataChanged } from "../utils/workspaceEvents";

const PAGE_SIZE = 25;

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export default function HistoryPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [items, setItems] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notification, setNotification] = useState(null);
  const [dialogAction, setDialogAction] = useState(null);
  const [page, setPage] = useState(0);
  const requestSequence = useRef(0);
  const selection = useRecordSelection();

  const loadHistory = async (searchTerm = search, requestId = ++requestSequence.current) => {
    setLoading(true);
    try {
      const { data } = await api.get("/api/history", { params: { search: searchTerm } });
      if (requestId !== requestSequence.current) return;
      setItems(data.items);
      setHistoryTotal(data.all_total);
      selection.clear();
      setNotification(current => current?.type === "error" ? null : current);
    } catch (error) {
      if (requestId !== requestSequence.current) return;
      setItems([]);
      setHistoryTotal(0);
      selection.clear();
      setNotification({
        type: "error",
        message: error.response?.data?.detail || "Could not load history. Check the backend connection.",
      });
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    const requestId = ++requestSequence.current;
    const timer = window.setTimeout(() => loadHistory(search, requestId), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  const exportSelected = () => {
    const rows = items.filter(item => selection.has(item.entry_id));
    if (!rows.length) return;
    const csvRows = [
      ["Entry ID", "Evidence ID", "Filename", "SHA-256", "Analysis Status", "Uploaded UTC"],
      ...rows.map(item => [item.entry_id, item.evidence_id, item.filename, item.sha256, item.analysis_status, item.uploaded_at]),
    ];
    const csv = csvRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "pixeltrace-evidence-history.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const confirmDeletion = async () => {
    if (!dialogAction) return;
    setBusy(true);
    setNotification(null);
    try {
      const response = dialogAction.type === "single"
        ? await api.delete(`/api/history/${dialogAction.item.entry_id}`, {
          data: { confirm_deletion: true },
        })
        : dialogAction.type === "selected"
          ? await api.delete("/api/history/selected", {
            data: { entry_ids: selection.toArray(), confirm_deletion: true },
          })
          : await api.delete("/api/history", {
            data: { confirm_deletion: true, search: dialogAction.type === "filtered" ? search : "" },
          });
      const deleted = response.data.deleted;
      setDialogAction(null);
      selection.clear();
      setNotification({
        type: "success",
        message: `${deleted} history record(s) removed. Original evidence files and analysis records were retained.`,
      });
      await loadHistory(search);
      notifyDataChanged("history");
    } catch (error) {
      setDialogAction(null);
      setNotification({
        type: "error",
        message: error.response?.data?.detail || "History deletion failed. No evidence files were deleted.",
      });
    } finally {
      setBusy(false);
    }
  };

  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageItems = items.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pageEntryIds = pageItems.map(item => item.entry_id);
  const { allPageSelected, partiallyPageSelected } = selection.getPageState(pageEntryIds);

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / HISTORY"
        title="Evidence History"
        description="Trace active evidence records through upload and analysis activity. Removing a history entry does not delete evidence."
        action={
          <div className="page-title-actions-group">
            {isAdmin && search.trim() && items.length > 0 && (
              <button className="button danger-outline compact" disabled={busy} onClick={() => setDialogAction({ type: "filtered" })}>
                <Trash2 size={14} />Delete Filtered ({items.length})
              </button>
            )}
            {isAdmin && (
              <button className="button danger-outline compact" disabled={!historyTotal || busy} onClick={() => setDialogAction({ type: "all" })}>
                <Trash2 size={14} />Delete All ({historyTotal})
              </button>
            )}
            <Link className="button primary compact" to="/upload"><UploadCloud size={15} />Upload Evidence</Link>
          </div>
        }
      />
      {notification && (
        <div className={`history-notice ${notification.type}`} role={notification.type === "error" ? "alert" : "status"}>
          <span>{notification.message}</span>
          <button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotification(null)}><X size={16} /></button>
        </div>
      )}
      <AdminDeleteNotice />

      <section className="history-panel panel">
        <div className="history-toolbar">
          <label className="search history-search">
            <Search size={16} />
            <input
              aria-label="Search history by filename"
              placeholder="Search history by filename..."
              value={search}
              onChange={event => {
                selection.clear();
                setSearch(event.target.value);
                setPage(0);
              }}
            />
          </label>
          <div className="evidence-result-count">
            <span>{items.length.toLocaleString()} matching · {historyTotal.toLocaleString()} total history records</span>
            {isAdmin && items.length > 0 && items.length <= 500 && (
              <button
                className="button ghost compact"
                type="button"
                disabled={busy || (selection.selectedCount === items.length && items.every(item => selection.has(item.entry_id)))}
                onClick={() => selection.selectAll(items.map(item => item.entry_id))}
              >
                Select Filtered ({items.length})
              </button>
            )}
          </div>
        </div>

        {isAdmin && (
          <BulkActionToolbar
            selectedCount={selection.selectedCount}
            recordLabel="history record"
            onDeleteSelected={() => setDialogAction({ type: "selected" })}
            deleteDisabled={selection.selectedCount > 500}
            warning={selection.selectedCount > 500 ? "Select up to 500 records per batch." : ""}
            onExportSelected={exportSelected}
            exportLabel="Export Selected"
            onClear={selection.clear}
            busy={busy}
          />
        )}

        {loading ? <div className="empty"><Clock3 size={18} /> Loading history...</div> : items.length ? (
          <div className="history-table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  {isAdmin && (
                    <th className="checkbox-col">
                      <SelectAllCheckbox
                        checked={allPageSelected}
                        indeterminate={partiallyPageSelected}
                        onChange={() => selection.togglePage(pageEntryIds)}
                        label="Select all history records on this page"
                      />
                    </th>
                  )}
                  <th>Evidence</th>
                  <th>Uploaded (IST)</th>
                  <th>SHA-256 status</th>
                  <th>Analysis status</th>
                  <th>Similarity results</th>
                  <th className="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map(item => (
                  <tr key={item.entry_id} className={selection.has(item.entry_id) ? "row-selected" : ""}>
                    {isAdmin && (
                      <td className="checkbox-col">
                        <input
                          className="history-checkbox"
                          type="checkbox"
                          aria-label={`Select ${item.filename}`}
                          checked={selection.has(item.entry_id)}
                          onChange={() => selection.toggle(item.entry_id)}
                        />
                      </td>
                    )}
                    <td className="history-file">
                      <strong>{item.filename}</strong>
                      <small>E-{String(item.evidence_id).padStart(6, "0")} · SHA-256 {item.sha256.slice(0, 16)}...</small>
                    </td>
                    <td className="history-date">{formatTimestamp(item.uploaded_at)}</td>
                    <td><span className={`badge ${item.sha256_status === "recorded" ? "history-recorded" : "history-missing"}`}>{item.sha256_status}</span></td>
                    <td>
                      <span className={`badge analysis-${item.analysis_status}`}>{item.analysis_status.replaceAll("_", " ")}</span>
                      {!!item.analysis_history.length && <small className="analysis-run-count">{item.analysis_history.length} run(s)</small>}
                    </td>
                    <td className="history-results">
                      {item.similarity_results.length ? (
                        item.similarity_results.map((match, index) => (
                          <div className="history-match" key={`${match.evidence_id}-${index}`}>
                            <span className={`badge ${match.classification}`}>{match.classification.replaceAll("_", " ")}</span>
                            <span>{match.filename}</span>
                            <small>{match.similarity_percent ?? "—"}% · distance {match.hamming_distance ?? "—"}</small>
                          </div>
                        ))
                      ) : item.analysis_history.length ? <span className="muted">No matches in latest analysis</span> : <span className="muted">Not analyzed</span>}
                    </td>
                    <td className="actions-col">
                      <button
                        className="button danger-outline compact"
                        type="button"
                        disabled={!isAdmin || busy}
                        title={!isAdmin ? "Administrator permission required to delete history" : `Delete history record for ${item.filename}`}
                        aria-label={`Delete history record for ${item.filename}`}
                        onClick={() => isAdmin && setDialogAction({ type: "single", item })}
                      >
                        {isAdmin ? <Trash2 size={14} /> : <Lock size={14} />}Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty">No history records found. Upload images to start an investigation.</div>}

        <RecordTablePagination
          total={items.length}
          page={currentPage}
          pageSize={PAGE_SIZE}
          loading={loading}
          label="records"
          onPageChange={setPage}
        />
      </section>

      <p className="history-safety-note">Removing history only hides these records. It never deletes original evidence files, hashes, analysis results, or audit logs.</p>

      <ConfirmDialog
        open={Boolean(dialogAction && isAdmin)}
        title={
          dialogAction?.type === "single"
            ? `Remove history record for "${dialogAction.item.filename}"?`
            : dialogAction?.type === "all"
              ? "Delete all evidence history records?"
              : dialogAction?.type === "filtered"
                ? "Delete filtered history records?"
                : "Delete selected history records?"
        }
        affectedCount={
          dialogAction?.type === "single"
            ? 1
            : dialogAction?.type === "all"
              ? historyTotal
              : dialogAction?.type === "filtered"
                ? items.length
                : selection.selectedCount
        }
        affectedLabel="history record"
        description={
          `This action removes history entries from the History page only. Original evidence files, SHA-256 hashes, analysis results, and protected audit logs remain preserved.${dialogAction?.type === "filtered" ? ` Only records matching "${search}" are in scope.` : ""}`
        }
        confirmLabel="Confirm Removal"
        busy={busy}
        onCancel={() => setDialogAction(null)}
        onConfirm={confirmDeletion}
      />
    </AppLayout>
  );
}
