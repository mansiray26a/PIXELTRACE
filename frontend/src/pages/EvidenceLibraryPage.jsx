import { useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import EvidenceDownloadButton from "../components/EvidenceDownloadButton";
import PageTitle from "../components/PageTitle";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

export default function EvidenceLibraryPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [files, setFiles] = useState([]);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showInactive, setShowInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const loadFiles = async (includeInactive = showInactive) => {
    setLoading(true);
    try {
      const { data } = await api.get("/api/files", {
        params: { include_inactive: includeInactive },
      });
      setFiles(data);
      setSelectedIds(new Set());
      setNotice(current => current?.type === "error" ? null : current);
      return true;
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not load evidence. Check the backend connection.",
      });
      return false;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFiles(false);
  }, []);

  const filtered = useMemo(
    () => files.filter(file => file.original_name.toLowerCase().includes(query.toLowerCase())),
    [files, query],
  );
  const activeFiltered = filtered.filter(file => file.storage_status === "active");
  const allVisibleSelected = activeFiltered.length > 0
    && activeFiltered.every(file => selectedIds.has(file.id));

  const toggleSelection = id => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const permanentlyDeleteSelected = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const { data } = await api.delete("/api/files/permanent", {
        data: {
          evidence_ids: Array.from(selectedIds),
          confirm_permanent_deletion: true,
        },
      });
      setDeleteDialogOpen(false);
      const refreshed = await loadFiles();
      setNotice(!refreshed
        ? { type: "error", message: "Deletion completed, but evidence records could not be refreshed." }
        : data.failed.length
        ? {
          type: "error",
          message: `${data.deleted} payload(s) deleted; ${data.failed.length} could not be deleted. Evidence metadata and hashes remain preserved.`,
        }
        : {
          type: "success",
          message: `${data.deleted} payload(s) permanently deleted. Evidence records, SHA-256 hashes, and analysis/audit history remain preserved.`,
        });
    } catch (requestError) {
      setDeleteDialogOpen(false);
      await loadFiles();
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not permanently delete the selected evidence payloads.",
      });
    } finally {
      setBusy(false);
    }
  };

  const changeInactiveVisibility = async event => {
    const enabled = event.target.checked;
    setShowInactive(enabled);
    await loadFiles(enabled);
  };

  return (
    <AppLayout>
      <PageTitle eyebrow="CUSTODY VIEW" title="Evidence Library" />
      {notice && <div className={`history-notice ${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>{notice.message}</div>}
      <div className="notice">
        History clearing only hides history entries. Permanent payload deletion is a separate, confirmed operation; it preserves SHA-256 records and audit history.
      </div>
      <div className="toolbar evidence-toolbar">
        <div className="search"><input aria-label="Search evidence" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search evidence..." /></div>
        <label className="evidence-inactive-toggle">
          <input type="checkbox" checked={showInactive} onChange={changeInactiveVisibility} disabled={loading} />
          Show inactive records
        </label>
        {isAdmin && <div className="selection-actions">
          <button className="button ghost compact" disabled={!activeFiltered.length || allVisibleSelected} onClick={() => setSelectedIds(new Set(activeFiltered.map(file => file.id)))}>Select All</button>
          <button className="button ghost compact" disabled={!selectedIds.size || busy} onClick={() => setSelectedIds(new Set())}>Deselect All</button>
          <button className="button danger-outline compact" disabled={!selectedIds.size || busy} onClick={() => setDeleteDialogOpen(true)}>
            <Trash2 size={14} />Permanently Delete Selected
          </button>
        </div>}
      </div>
      <section className="panel evidence-library-panel">
        <div className="table-scroll"><table><thead><tr>
          {isAdmin && <th>Select</th>}<th>Evidence</th><th>Status</th><th>Format</th><th>Dimensions</th><th>Size</th><th>SHA-256</th><th>Uploaded (IST)</th><th>Payload</th>
        </tr></thead>
          <tbody>{filtered.map(file => <tr key={file.id}>
            {isAdmin && <td>{file.storage_status === "active" ? <input
              className="history-checkbox"
              type="checkbox"
              aria-label={`Select evidence ${file.original_name}`}
              checked={selectedIds.has(file.id)}
              onChange={() => toggleSelection(file.id)}
            /> : "—"}</td>}
            <td>{file.original_name}</td>
            <td><span className={`badge evidence-${file.storage_status}`}>{file.storage_status.replaceAll("_", " ")}</span></td>
            <td>{file.format || "Opaque (exact-only)"}</td><td>{file.width && file.height ? `${file.width} × ${file.height}` : "—"}</td>
            <td>{(file.file_size / 1024).toFixed(1)} KB</td><td className="hash">{file.sha256.slice(0, 20)}...</td>
            <td>{formatTimestamp(file.created_at)}</td>
            <td><EvidenceDownloadButton evidence={file} /></td>
          </tr>)}</tbody>
        </table></div>
        {!filtered.length && <div className="empty">{loading ? "Loading evidence records…" : "No matching evidence found."}</div>}
      </section>
      {deleteDialogOpen && isAdmin && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDeleteDialogOpen(false); }}>
        <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="evidence-delete-title">
          <div className="dialog-icon"><Trash2 size={20} /></div>
          <h2 id="evidence-delete-title">Permanently delete {selectedIds.size} evidence payload(s)?</h2>
          <p>This irreversibly removes the selected image files from storage. Their evidence records, SHA-256 hashes, pHash values, and analysis/audit history remain in the database. History clearing does not perform this operation.</p>
          <div className="dialog-actions">
            <button className="button ghost" disabled={busy} onClick={() => setDeleteDialogOpen(false)}>Cancel</button>
            <button className="button danger-outline" disabled={busy} onClick={permanentlyDeleteSelected}>{busy ? "Deleting…" : "Confirm Permanent Deletion"}</button>
          </div>
        </section>
      </div>}
    </AppLayout>
  );
}
