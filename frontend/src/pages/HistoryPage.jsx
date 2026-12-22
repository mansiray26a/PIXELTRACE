import { useEffect, useRef, useState } from "react";
import { Clock3, Search, Trash2, UploadCloud, X } from "lucide-react";
import { Link } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

const PAGE_SIZE = 50;

export default function HistoryPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [items, setItems] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notification, setNotification] = useState(null);
  const [dialogAction, setDialogAction] = useState(null);
  const [page, setPage] = useState(0);
  const requestSequence = useRef(0);

  const loadHistory = async (searchTerm = search, requestId = ++requestSequence.current) => {
    setLoading(true);
    try {
      const { data } = await api.get("/api/history", { params: { search: searchTerm } });
      if (requestId !== requestSequence.current) return;
      setItems(data.items);
      setHistoryTotal(data.all_total);
      setSelected(new Set());
      setNotification(current => current?.type === "error" ? null : current);
    } catch (error) {
      if (requestId !== requestSequence.current) return;
      setItems([]);
      setHistoryTotal(0);
      setSelected(new Set());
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

  const toggleEntry = entryId => {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  };

  const confirmDeletion = async () => {
    if (!dialogAction) return;
    setBusy(true);
    setNotification(null);
    try {
      const response = dialogAction === "selected"
        ? await api.delete("/api/history/selected", {
          data: { entry_ids: Array.from(selected), confirm_deletion: true },
        })
        : await api.delete("/api/history", {
          data: { confirm_deletion: true, search: dialogAction === "filtered" ? search : "" },
        });
      const deleted = response.data.deleted;
      setDialogAction(null);
      setSelected(new Set());
      setNotification({
        type: "success",
        message: `${deleted} history record(s) removed. Original evidence files and analysis records were retained.`,
      });
      await loadHistory(search);
    } catch (error) {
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
  const selectedOnPage = pageItems.filter(item => selected.has(item.entry_id)).length;
  const allPageSelected = pageItems.length > 0 && selectedOnPage === pageItems.length;
  const partiallySelected = selectedOnPage > 0 && !allPageSelected;

  const toggleCurrentPage = () => {
    setSelected(current => {
      const next = new Set(current);
      if (allPageSelected) pageItems.forEach(item => next.delete(item.entry_id));
      else pageItems.forEach(item => next.add(item.entry_id));
      return next;
    });
  };

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / HISTORY"
        title="Evidence History"
        description="Trace active evidence records through upload and analysis activity. Removing a history entry does not delete evidence."
      />
      {notification && (
        <div className={`history-notice ${notification.type}`} role={notification.type === "error" ? "alert" : "status"}>
          <span>{notification.message}</span>
          <button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotification(null)}><X size={16} /></button>
        </div>
      )}

      <section className="history-panel panel">
        <div className="history-toolbar">
          <label className="search history-search">
            <Search size={17} />
            <input
              aria-label="Search history by filename"
              placeholder="Search history by filename..."
              value={search}
              onChange={event => {
                setSelected(new Set());
                setSearch(event.target.value);
                setPage(0);
              }}
            />
          </label>
          <Link className="button primary" to="/upload"><UploadCloud size={16} />Search New Images</Link>
        </div>

        {isAdmin && <div className="history-actions">
          <div className="selection-actions">
            <SelectAllCheckbox checked={allPageSelected} indeterminate={partiallySelected} onChange={toggleCurrentPage} label="Select all history records on this page" />
            <button className="button ghost" disabled={!pageItems.length || allPageSelected} onClick={toggleCurrentPage}>Select Page</button>
            <button className="button ghost" disabled={!items.length || items.length > 500 || (selected.size === items.length && items.every(item => selected.has(item.entry_id)))} onClick={() => setSelected(new Set(items.map(item => item.entry_id)))}>Select Filtered ({items.length})</button>
            <button className="button ghost" disabled={!selected.size} onClick={() => setSelected(new Set())}>Clear Selection</button>
            <span className="selection-count">{selected.size} selected</span>
          </div>
          <div className="deletion-actions">
            <button className="button danger-outline" disabled={!selected.size || selected.size > 500 || busy} onClick={() => setDialogAction("selected")}>
              <Trash2 size={15} />Remove Selected
            </button>
            {search.trim() && <button className="button danger-outline" disabled={!items.length || busy} onClick={() => setDialogAction("filtered")}>
              Clear Filtered ({items.length})
            </button>}
            <button className="button danger-outline" disabled={!historyTotal || busy} onClick={() => setDialogAction("all")}>
              Clear All History ({historyTotal})
            </button>
          </div>
        </div>}

        {loading ? <div className="empty"><Clock3 size={18} /> Loading history...</div> : items.length ? (
          <div className="history-table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  {isAdmin && <th><SelectAllCheckbox checked={allPageSelected} indeterminate={partiallySelected} onChange={toggleCurrentPage} label="Select all history records on this page" /></th>}
                  <th>Evidence</th>
                  <th>Uploaded (IST)</th>
                  <th>SHA-256 status</th>
                  <th>Analysis status</th>
                  <th>Similarity results</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map(item => (
                  <tr key={item.entry_id}>
                    {isAdmin && <td>
                      <input
                        className="history-checkbox"
                        type="checkbox"
                        aria-label={`Select ${item.filename}`}
                        checked={selected.has(item.entry_id)}
                        onChange={() => toggleEntry(item.entry_id)}
                      />
                    </td>}
                    <td className="history-file">
                      <strong>{item.filename}</strong>
                      <small>SHA-256 · {item.sha256.slice(0, 20)}...</small>
                    </td>
                    <td className="history-date">{formatTimestamp(item.uploaded_at)}</td>
                    <td><span className={`badge ${item.sha256_status === "recorded" ? "history-recorded" : "history-missing"}`}>{item.sha256_status}</span></td>
                    <td>
                      <span className={`badge analysis-${item.analysis_status}`}>{item.analysis_status.replaceAll("_", " ")}</span>
                      {!!item.analysis_history.length && <small className="analysis-run-count">{item.analysis_history.length} run(s)</small>}
                    </td>
                    <td className="history-results">
                      {item.similarity_results.length ? (
                        <>
                          {item.similarity_results.map((match, index) => (
                            <div className="history-match" key={`${match.evidence_id}-${index}`}>
                              <span className={`badge ${match.classification}`}>{match.classification.replaceAll("_", " ")}</span>
                              <span>{match.filename}</span>
                              <small>{match.similarity_percent ?? "—"}% · distance {match.hamming_distance ?? "—"}</small>
                            </div>
                          ))}
                        </>
                      ) : item.analysis_history.length ? <span className="muted">No matches in latest analysis</span> : <span className="muted">Not analyzed</span>}
                      {item.analysis_history.length > 1 && (
                        <details className="history-older-runs">
                          <summary>View all {item.analysis_history.length} analysis runs</summary>
                          {item.analysis_history.map(run => (
                            <div className="older-run" key={run.analysis_id}>
                              <strong>Analysis #{run.analysis_id} · {formatTimestamp(run.completed_at || run.created_at)}</strong>
                              <span>{run.matches.length ? run.matches.map(match => `${match.filename}: ${match.similarity_percent ?? "—"}%`).join("; ") : "No matches"}</span>
                            </div>
                          ))}
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="empty">No history records found. Upload images to start an investigation.</div>}
        <footer className="table-pagination">
          <span>Showing {items.length ? currentPage * PAGE_SIZE + 1 : 0}–{Math.min((currentPage + 1) * PAGE_SIZE, items.length)} of {items.length} matches</span>
          <div>
            <button className="button ghost compact" disabled={currentPage === 0 || loading} onClick={() => setPage(currentPage - 1)}>Previous</button>
            <button className="button ghost compact" disabled={currentPage + 1 >= pageCount || loading} onClick={() => setPage(currentPage + 1)}>Next</button>
          </div>
        </footer>
      </section>

      <p className="history-safety-note">Removing history only hides these records. It never deletes original evidence files, hashes, analysis results, or audit logs. Permanent evidence deletion is not available from this page.</p>

      {dialogAction && isAdmin && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDialogAction(null); }}>
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="history-dialog-title">
            <div className="dialog-icon"><Trash2 size={20} /></div>
            <h2 id="history-dialog-title">{dialogAction === "all" ? `Clear all ${historyTotal} history records?` : dialogAction === "filtered" ? `Clear ${items.length} filtered history record(s)?` : `Remove ${selected.size} selected record(s)?`}</h2>
            <p>This action removes history records from the History page. Original evidence files, SHA-256 hashes, analysis results, and protected audit logs will be retained.{dialogAction === "filtered" ? ` Only records matching “${search}” are in scope.` : ""}</p>
            <div className="dialog-actions">
              <button className="button ghost" disabled={busy} onClick={() => setDialogAction(null)}>Cancel</button>
              <button className="button primary" disabled={busy} onClick={confirmDeletion}>{busy ? "Removing..." : "Confirm Removal"}</button>
            </div>
          </section>
        </div>
      )}
    </AppLayout>
  );
}
