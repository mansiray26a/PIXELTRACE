import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, Trash2, X } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import EvidenceDownloadButton from "../components/EvidenceDownloadButton";
import EvidenceImage from "../components/EvidenceImage";
import PageTitle from "../components/PageTitle";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

const PAGE_SIZE = 25;

function prettyJson(value) {
  if (!value) return "No metadata recorded.";
  try {
    return JSON.stringify(typeof value === "string" ? JSON.parse(value) : value, null, 2);
  } catch {
    return String(value);
  }
}

export default function EvidenceLibraryPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [files, setFiles] = useState([]);
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showInactive, setShowInactive] = useState(false);
  const [sortBy, setSortBy] = useState("newest");
  const [formatFilter, setFormatFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [focusedEvidence, setFocusedEvidence] = useState(null);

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
    () => files
      .filter(file => file.original_name.toLowerCase().includes(query.toLowerCase()))
      .filter(file => formatFilter === "all" || (formatFilter === "images" ? Boolean(file.format) : !file.format))
      .sort((first, second) => sortBy === "name"
        ? first.original_name.localeCompare(second.original_name)
        : sortBy === "largest"
          ? second.file_size - first.file_size
          : new Date(second.created_at) - new Date(first.created_at)),
    [files, query, formatFilter, sortBy],
  );
  const activeFiltered = filtered.filter(file => file.storage_status === "active");
  const activeCount = files.filter(file => file.storage_status === "active").length;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageFiles = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pageActiveIds = pageFiles.filter(file => file.storage_status === "active").map(file => file.id);
  const selectedCount = selectedIds.size;
  const pageSelectedCount = pageActiveIds.filter(id => selectedIds.has(id)).length;
  const allPageSelected = pageActiveIds.length > 0 && pageSelectedCount === pageActiveIds.length;
  const partiallySelected = pageSelectedCount > 0 && !allPageSelected;

  useEffect(() => {
    setPage(0);
    setSelectedIds(new Set());
  }, [query, formatFilter, sortBy, showInactive]);

  const toggleSelection = id => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const permanentlyDelete = async () => {
    if (!deleteDialog) return;
    setBusy(true);
    setNotice(null);
    try {
      const { data } = deleteDialog.type === "all"
        ? await api.delete("/api/files/permanent/all", {
          data: { confirm_permanent_deletion: true },
        })
        : await api.delete("/api/files/permanent", {
          data: {
            evidence_ids: Array.from(selectedIds),
            confirm_permanent_deletion: true,
          },
        });
      setDeleteDialog(null);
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
      setDeleteDialog(null);
      await loadFiles();
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not permanently delete the selected evidence payloads.",
      });
    } finally {
      setBusy(false);
    }
  };

  const toggleCurrentPage = () => {
    setSelectedIds(current => {
      const next = new Set(current);
      if (allPageSelected) pageActiveIds.forEach(id => next.delete(id));
      else pageActiveIds.forEach(id => next.add(id));
      return next;
    });
  };

  const selectFiltered = () => {
    if (activeFiltered.length > 500) return;
    setSelectedIds(new Set(activeFiltered.map(file => file.id)));
  };

  const changeInactiveVisibility = async event => {
    const enabled = event.target.checked;
    setShowInactive(enabled);
    await loadFiles(enabled);
  };

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / EVIDENCE"
        title="Evidence"
        description="Inspect retained evidence metadata, integrity hashes, availability, and securely served originals."
      />
      {notice && <div className={`history-notice ${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>{notice.message}</div>}
      <div className="notice">
        History clearing only hides history entries. Permanent payload deletion is a separate, confirmed operation; it preserves SHA-256 records and audit history.
      </div>
      <div className="toolbar evidence-toolbar">
        <div className="evidence-filter-row">
          <div className="search"><input aria-label="Search evidence" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search filenames or evidence..." /></div>
          <label className="evidence-filter-select"><span>File class</span><select value={formatFilter} onChange={event => setFormatFilter(event.target.value)}>
            <option value="all">All evidence</option><option value="images">Images</option><option value="opaque">Exact-only files</option>
          </select></label>
          <label className="evidence-filter-select"><span>Sort by</span><select value={sortBy} onChange={event => setSortBy(event.target.value)}>
            <option value="newest">Most recent</option><option value="name">Filename</option><option value="largest">Largest file</option>
          </select></label>
          <label className="evidence-inactive-toggle">
            <input type="checkbox" checked={showInactive} onChange={changeInactiveVisibility} disabled={loading} />
            Include inactive
          </label>
        </div>
        {isAdmin && <div className={`bulk-toolbar${selectedCount ? " has-selection" : ""}`}>
          <div className="bulk-toolbar-selection">
            <SelectAllCheckbox
              checked={allPageSelected}
              indeterminate={partiallySelected}
              onChange={toggleCurrentPage}
              label="Select all active evidence on this page"
            />
            <span>{selectedCount ? `${selectedCount} selected` : "Select evidence"}</span>
            <button className="button ghost compact" disabled={!pageActiveIds.length || allPageSelected} onClick={toggleCurrentPage}>Select Page</button>
            <button className="button ghost compact" disabled={!activeFiltered.length || activeFiltered.length > 500 || (selectedCount === activeFiltered.length && activeFiltered.every(file => selectedIds.has(file.id)))} onClick={selectFiltered}>
              Select Filtered{activeFiltered.length ? ` (${activeFiltered.length})` : ""}
            </button>
            <button className="button ghost compact" disabled={!selectedCount || busy} onClick={() => setSelectedIds(new Set())}>Clear</button>
          </div>
          <div className="bulk-toolbar-actions">
            {selectedCount > 500 && <span className="bulk-limit-warning">Select up to 500 records per batch.</span>}
            <button className="button danger-outline compact" disabled={!selectedCount || selectedCount > 500 || busy} onClick={() => setDeleteDialog({ type: "selected" })}>
              <Trash2 size={14} />Delete Selected
            </button>
            <button className="button danger-outline compact" disabled={!activeCount || busy} onClick={() => setDeleteDialog({ type: "all" })}>
              <Trash2 size={14} />Delete All Active ({activeCount})
            </button>
          </div>
        </div>}
        <div className="evidence-result-count">
          <span>{filtered.length.toLocaleString()} matching records · {activeCount.toLocaleString()} active in workspace</span>
          <span>Page {currentPage + 1} of {pageCount}</span>
        </div>
      </div>
      <section className="panel evidence-library-panel">
        <div className="table-scroll"><table><thead><tr>
          {isAdmin && <th><SelectAllCheckbox checked={allPageSelected} indeterminate={partiallySelected} onChange={toggleCurrentPage} label="Select all active evidence on this page" /></th>}
          <th>Evidence ID / Filename</th><th>Status</th><th>Type</th><th>Dimensions</th><th>Size</th><th>SHA-256</th><th>Uploaded (IST)</th><th>Inspect / Payload</th>
        </tr></thead>
          <tbody>{pageFiles.map(file => <tr key={file.id}>
            {isAdmin && <td>{file.storage_status === "active" ? <input
              className="history-checkbox"
              type="checkbox"
              aria-label={`Select evidence ${file.original_name}`}
              checked={selectedIds.has(file.id)}
              onChange={() => toggleSelection(file.id)}
            /> : "—"}</td>}
            <td><span className="evidence-identifier">E-{String(file.id).padStart(6, "0")}</span><strong className="evidence-filename">{file.original_name}</strong></td>
            <td><span className={`badge evidence-${file.storage_status}`}>{file.storage_status.replaceAll("_", " ")}</span></td>
            <td>{file.format || "Opaque (exact-only)"}</td><td>{file.width && file.height ? `${file.width} × ${file.height}` : "—"}</td>
            <td>{(file.file_size / 1024).toFixed(1)} KB</td><td className="hash">{file.sha256.slice(0, 20)}...</td>
            <td>{formatTimestamp(file.created_at)}</td>
            <td><div className="evidence-row-actions">
              <button className="button ghost compact" type="button" onClick={() => setFocusedEvidence(file)}><Eye size={14} />Inspect</button>
              <EvidenceDownloadButton evidence={file} />
            </div></td>
          </tr>)}</tbody>
        </table></div>
        {!filtered.length && <div className="empty">{loading ? "Loading evidence records…" : "No matching evidence found."}</div>}
        <footer className="table-pagination">
          <span>Showing {filtered.length ? currentPage * PAGE_SIZE + 1 : 0}–{Math.min((currentPage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length}</span>
          <div>
            <button className="button ghost compact" disabled={currentPage === 0 || loading} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={14} />Previous</button>
            <button className="button ghost compact" disabled={currentPage + 1 >= pageCount || loading} onClick={() => setPage(currentPage + 1)}>Next<ChevronRight size={14} /></button>
          </div>
        </footer>
      </section>
      {deleteDialog && isAdmin && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setDeleteDialog(null); }}>
        <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="evidence-delete-title">
          <div className="dialog-icon"><Trash2 size={20} /></div>
          <h2 id="evidence-delete-title">{deleteDialog.type === "all" ? `Permanently delete all ${activeCount} active evidence payloads?` : `Permanently delete ${selectedCount} selected evidence payload(s)?`}</h2>
          <p>{deleteDialog.type === "all" ? "This applies to every active payload in the workspace, regardless of search or file-type filters." : "This irreversibly removes only the selected active payloads."} Evidence metadata, SHA-256 hashes, analysis history, and protected audit records remain. Original evidence payload deletion cannot be undone.</p>
          <div className="dialog-actions">
            <button className="button ghost" disabled={busy} onClick={() => setDeleteDialog(null)}>Cancel</button>
            <button className="button danger-outline" disabled={busy} onClick={permanentlyDelete}>{busy ? "Deleting…" : "Confirm Permanent Deletion"}</button>
          </div>
        </section>
      </div>}
      {focusedEvidence && <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setFocusedEvidence(null); }}>
        <section className="confirmation-dialog evidence-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="evidence-detail-title">
          <header className="evidence-detail-header"><div><span className="eyebrow">EVIDENCE E-{String(focusedEvidence.id).padStart(6, "0")}</span><h2 id="evidence-detail-title">{focusedEvidence.original_name}</h2></div>
            <button className="icon-button" aria-label="Close evidence details" onClick={() => setFocusedEvidence(null)}><X size={18} /></button></header>
          {focusedEvidence.format ? <EvidenceImage evidence={focusedEvidence} className="evidence-detail-preview" /> : <div className="provenance-preview-unavailable">Opaque evidence · preview is not available</div>}
          <dl className="evidence-detail-metadata">
            <dt>SHA-256</dt><dd className="hash">{focusedEvidence.sha256}</dd>
            <dt>Perceptual hash</dt><dd className="hash">{focusedEvidence.phash || "Not available"}</dd>
            <dt>Format / dimensions</dt><dd>{focusedEvidence.format || "Exact-only file"} · {focusedEvidence.width && focusedEvidence.height ? `${focusedEvidence.width} × ${focusedEvidence.height}` : "Dimensions unavailable"}</dd>
            <dt>File size / uploaded</dt><dd>{(focusedEvidence.file_size / 1024).toFixed(1)} KB · {formatTimestamp(focusedEvidence.created_at)}</dd>
          </dl>
          <details className="evidence-metadata-details"><summary>EXIF metadata</summary><pre>{prettyJson(focusedEvidence.exif_json)}</pre></details>
          <div className="dialog-actions"><EvidenceDownloadButton evidence={focusedEvidence} /><button className="button ghost" onClick={() => setFocusedEvidence(null)}>Close</button></div>
        </section>
      </div>}
    </AppLayout>
  );
}
