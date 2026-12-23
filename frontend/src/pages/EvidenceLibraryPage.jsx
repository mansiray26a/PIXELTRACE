import { useEffect, useMemo, useState } from "react";
import { Eye, Lock, Search, Trash2, X } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import AdminDeleteNotice from "../components/AdminDeleteNotice";
import BulkActionToolbar from "../components/BulkActionToolbar";
import ConfirmDialog from "../components/ConfirmDialog";
import EvidenceDownloadButton from "../components/EvidenceDownloadButton";
import EvidenceImage from "../components/EvidenceImage";
import PageTitle from "../components/PageTitle";
import RecordTablePagination from "../components/RecordTablePagination";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import useRecordSelection from "../hooks/useRecordSelection";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";
import { notifyDataChanged } from "../utils/workspaceEvents";

const PAGE_SIZE = 25;

function prettyJson(value) {
  if (!value) return "No metadata recorded.";
  try {
    return JSON.stringify(typeof value === "string" ? JSON.parse(value) : value, null, 2);
  } catch {
    return String(value);
  }
}

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export default function EvidenceLibraryPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [files, setFiles] = useState([]);
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [sortBy, setSortBy] = useState("newest");
  const [formatFilter, setFormatFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [focusedEvidence, setFocusedEvidence] = useState(null);
  const selection = useRecordSelection();

  const loadFiles = async (includeInactive = showInactive) => {
    setLoading(true);
    try {
      const { data } = await api.get("/api/files", {
        params: { include_inactive: includeInactive },
      });
      setFiles(data);
      selection.clear();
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
      .filter(file => file.original_name.toLowerCase().includes(query.toLowerCase())
        || String(file.sha256 || "").toLowerCase().includes(query.toLowerCase()))
      .filter(file => formatFilter === "all" || (formatFilter === "images" ? Boolean(file.format) : !file.format))
      .sort((first, second) => sortBy === "name"
        ? first.original_name.localeCompare(second.original_name)
        : sortBy === "largest"
          ? second.file_size - first.file_size
          : sortBy === "oldest"
            ? new Date(first.created_at) - new Date(second.created_at)
            : new Date(second.created_at) - new Date(first.created_at)),
    [files, query, formatFilter, sortBy],
  );

  const isFiltered = Boolean(query.trim()) || formatFilter !== "all";
  const activeFiltered = filtered.filter(file => file.storage_status === "active");
  const activeCount = files.filter(file => file.storage_status === "active").length;
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageFiles = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pageActiveIds = pageFiles.filter(file => file.storage_status === "active").map(file => file.id);
  const { allPageSelected, partiallyPageSelected } = selection.getPageState(pageActiveIds);

  useEffect(() => {
    setPage(0);
    selection.clear();
  }, [query, formatFilter, sortBy, showInactive]);

  const exportSelected = () => {
    const selectedRows = files.filter(file => selection.has(file.id));
    if (!selectedRows.length) return;
    const rows = [
      ["ID", "Filename", "Status", "Format", "Width", "Height", "Size Bytes", "SHA-256", "Uploaded UTC"],
      ...selectedRows.map(file => [
        `E-${String(file.id).padStart(6, "0")}`,
        file.original_name,
        file.storage_status,
        file.format || "Exact-only",
        file.width ?? "",
        file.height ?? "",
        file.file_size,
        file.sha256,
        file.created_at,
      ]),
    ];
    const csv = rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "pixeltrace-evidence-export.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const permanentlyDelete = async () => {
    if (!deleteDialog) return;
    setBusy(true);
    setNotice(null);
    try {
      let response;
      if (deleteDialog.type === "single") {
        response = await api.delete(`/api/files/permanent/${deleteDialog.file.id}`, {
          data: { confirm_permanent_deletion: true },
        });
      } else if (deleteDialog.type === "all") {
        response = await api.delete("/api/files/permanent/all", {
          data: { confirm_permanent_deletion: true },
        });
      } else if (deleteDialog.type === "filtered") {
        response = await api.delete("/api/files/permanent/all", {
          data: {
            confirm_permanent_deletion: true,
            search: query.trim(),
            file_class: formatFilter,
          },
        });
      } else {
        response = await api.delete("/api/files/permanent", {
          data: {
            evidence_ids: selection.toArray(),
            confirm_permanent_deletion: true,
          },
        });
      }
      const { data } = response;
      setDeleteDialog(null);
      const refreshed = await loadFiles();
      notifyDataChanged("evidence");
      setNotice(!refreshed
        ? { type: "error", message: "Deletion completed, but evidence records could not be refreshed." }
        : data.failed?.length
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

  const changeInactiveVisibility = async event => {
    const enabled = event.target.checked;
    setShowInactive(enabled);
    await loadFiles(enabled);
  };

  const dialogConfig = (() => {
    if (!deleteDialog) return null;
    if (deleteDialog.type === "single") {
      return {
        title: `Permanently delete "${deleteDialog.file.original_name}"?`,
        affectedCount: 1,
        description: "This irreversibly removes the original stored evidence payload from disk. Its metadata record, SHA-256 hash, analysis history, and protected audit logs will be preserved.",
        requirePhrase: "",
      };
    }
    if (deleteDialog.type === "all") {
      return {
        title: "Permanently delete all active evidence?",
        affectedCount: activeCount,
        description: "This irreversibly removes EVERY active evidence payload in the workspace, regardless of current filters. Metadata records, SHA-256 hashes, analysis history, and audit logs are retained.",
        requirePhrase: "DELETE ALL",
      };
    }
    if (deleteDialog.type === "filtered") {
      return {
        title: "Permanently delete filtered active evidence?",
        affectedCount: activeFiltered.length,
        description: `This irreversibly removes only the ${activeFiltered.length} active payload(s) matching the current search and file-class filter. Unmatched records remain untouched.`,
        requirePhrase: "DELETE",
      };
    }
    return {
      title: "Permanently delete selected evidence?",
      affectedCount: selection.selectedCount,
      description: "This irreversibly removes only the selected active evidence payloads. Metadata records, SHA-256 hashes, analysis history, and protected audit logs remain preserved.",
      requirePhrase: "",
    };
  })();

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / EVIDENCE"
        title="Evidence"
        description="Inspect retained evidence metadata, integrity hashes, availability, and securely served originals."
        action={isAdmin && (
          <div className="page-title-actions-group">
            {isFiltered && activeFiltered.length > 0 && (
              <button
                className="button danger-outline compact"
                type="button"
                disabled={busy}
                onClick={() => setDeleteDialog({ type: "filtered" })}
              >
                <Trash2 size={14} />Delete Filtered ({activeFiltered.length})
              </button>
            )}
            <button
              className="button danger-outline compact"
              type="button"
              disabled={!activeCount || busy}
              onClick={() => setDeleteDialog({ type: "all" })}
            >
              <Trash2 size={14} />Delete All ({activeCount})
            </button>
          </div>
        )}
      />
      {notice && (
        <div className={`history-notice ${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>
          <span>{notice.message}</span>
          <button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15} /></button>
        </div>
      )}
      <AdminDeleteNotice />
      <div className="notice">
        Permanent payload deletion removes the stored original file on disk. SHA-256 integrity records, lifecycle records, and protected audit logs are retained for forensic traceability.
      </div>

      <div className="toolbar evidence-toolbar">
        <div className="evidence-filter-row">
          <div className="search">
            <Search size={15} />
            <input
              aria-label="Search evidence"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search filenames or SHA-256..."
            />
          </div>
          <label className="evidence-filter-select">
            <span>File class</span>
            <select value={formatFilter} onChange={event => setFormatFilter(event.target.value)}>
              <option value="all">All evidence</option>
              <option value="images">Images</option>
              <option value="opaque">Exact-only files</option>
            </select>
          </label>
          <label className="evidence-filter-select">
            <span>Sort by</span>
            <select value={sortBy} onChange={event => setSortBy(event.target.value)}>
              <option value="newest">Most recent</option>
              <option value="oldest">Oldest first</option>
              <option value="name">Filename</option>
              <option value="largest">Largest file</option>
            </select>
          </label>
          <label className="evidence-inactive-toggle">
            <input type="checkbox" checked={showInactive} onChange={changeInactiveVisibility} disabled={loading} />
            Include inactive
          </label>
        </div>
        <div className="evidence-result-count">
          <span>{filtered.length.toLocaleString()} matching record(s) · {activeCount.toLocaleString()} active in workspace</span>
          {isAdmin && activeFiltered.length > 0 && activeFiltered.length <= 500 && (
            <button
              className="button ghost compact"
              type="button"
              disabled={busy || (selection.selectedCount === activeFiltered.length && activeFiltered.every(file => selection.has(file.id)))}
              onClick={() => selection.selectAll(activeFiltered.map(file => file.id))}
            >
              Select all matching ({activeFiltered.length})
            </button>
          )}
        </div>
      </div>

      {isAdmin && (
        <BulkActionToolbar
          selectedCount={selection.selectedCount}
          recordLabel="evidence record"
          onDeleteSelected={() => setDeleteDialog({ type: "selected" })}
          deleteDisabled={selection.selectedCount > 500}
          warning={selection.selectedCount > 500 ? "Select up to 500 records per batch." : ""}
          onExportSelected={exportSelected}
          exportLabel="Export Selected"
          onClear={selection.clear}
          busy={busy}
        />
      )}

      <section className="panel evidence-library-panel">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {isAdmin && (
                  <th className="checkbox-col">
                    <SelectAllCheckbox
                      checked={allPageSelected}
                      indeterminate={partiallyPageSelected}
                      disabled={!pageActiveIds.length}
                      onChange={() => selection.togglePage(pageActiveIds)}
                      label="Select all active evidence on this page"
                    />
                  </th>
                )}
                <th>Evidence ID / Filename</th>
                <th>Status</th>
                <th>Type</th>
                <th>Dimensions</th>
                <th>Size</th>
                <th>SHA-256</th>
                <th>Uploaded (IST)</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageFiles.map(file => (
                <tr key={file.id} className={selection.has(file.id) ? "row-selected" : ""}>
                  {isAdmin && (
                    <td className="checkbox-col">
                      {file.storage_status === "active" ? (
                        <input
                          className="history-checkbox"
                          type="checkbox"
                          aria-label={`Select evidence ${file.original_name}`}
                          checked={selection.has(file.id)}
                          onChange={() => selection.toggle(file.id)}
                        />
                      ) : "—"}
                    </td>
                  )}
                  <td>
                    <span className="evidence-identifier">E-{String(file.id).padStart(6, "0")}</span>
                    <strong className="evidence-filename">{file.original_name}</strong>
                  </td>
                  <td><span className={`badge evidence-${file.storage_status}`}>{file.storage_status.replaceAll("_", " ")}</span></td>
                  <td>{file.format || "Exact-only"}</td>
                  <td>{file.width && file.height ? `${file.width} × ${file.height}` : "—"}</td>
                  <td>{(file.file_size / 1024).toFixed(1)} KB</td>
                  <td className="hash">{file.sha256.slice(0, 16)}...</td>
                  <td>{formatTimestamp(file.created_at)}</td>
                  <td className="actions-col">
                    <div className="evidence-row-actions">
                      <button className="button ghost compact" type="button" onClick={() => setFocusedEvidence(file)}>
                        <Eye size={14} />Inspect
                      </button>
                      <EvidenceDownloadButton evidence={file} />
                      {file.storage_status === "active" && (
                        <button
                          className="button danger-outline compact"
                          type="button"
                          disabled={!isAdmin || busy}
                          title={!isAdmin ? "Administrator permission required to delete evidence" : `Delete ${file.original_name}`}
                          aria-label={`Delete evidence ${file.original_name}`}
                          onClick={() => isAdmin && setDeleteDialog({ type: "single", file })}
                        >
                          {isAdmin ? <Trash2 size={14} /> : <Lock size={14} />}Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!filtered.length && <div className="empty">{loading ? "Loading evidence records…" : "No matching evidence found."}</div>}
        <RecordTablePagination
          total={filtered.length}
          page={currentPage}
          pageSize={PAGE_SIZE}
          loading={loading}
          label="records"
          onPageChange={setPage}
        />
      </section>

      <ConfirmDialog
        open={Boolean(deleteDialog && isAdmin)}
        title={dialogConfig?.title || ""}
        affectedCount={dialogConfig?.affectedCount}
        affectedLabel="active evidence payload"
        description={dialogConfig?.description || ""}
        requirePhrase={dialogConfig?.requirePhrase || ""}
        confirmLabel="Confirm Permanent Deletion"
        busy={busy}
        onCancel={() => setDeleteDialog(null)}
        onConfirm={permanentlyDelete}
      />

      {focusedEvidence && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setFocusedEvidence(null); }}>
          <section className="confirmation-dialog evidence-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="evidence-detail-title">
            <header className="evidence-detail-header">
              <div>
                <span className="eyebrow">EVIDENCE E-{String(focusedEvidence.id).padStart(6, "0")}</span>
                <h2 id="evidence-detail-title">{focusedEvidence.original_name}</h2>
              </div>
              <button className="icon-button" aria-label="Close evidence details" onClick={() => setFocusedEvidence(null)}><X size={18} /></button>
            </header>
            {focusedEvidence.format ? <EvidenceImage evidence={focusedEvidence} className="evidence-detail-preview" /> : <div className="provenance-preview-unavailable">Opaque evidence · preview is not available</div>}
            <dl className="evidence-detail-metadata">
              <dt>SHA-256</dt><dd className="hash">{focusedEvidence.sha256}</dd>
              <dt>Perceptual hash</dt><dd className="hash">{focusedEvidence.phash || "Not available"}</dd>
              <dt>Format / dimensions</dt><dd>{focusedEvidence.format || "Exact-only file"} · {focusedEvidence.width && focusedEvidence.height ? `${focusedEvidence.width} × ${focusedEvidence.height}` : "Dimensions unavailable"}</dd>
              <dt>File size / uploaded</dt><dd>{(focusedEvidence.file_size / 1024).toFixed(1)} KB · {formatTimestamp(focusedEvidence.created_at)}</dd>
            </dl>
            <details className="evidence-metadata-details"><summary>EXIF metadata</summary><pre>{prettyJson(focusedEvidence.exif_json)}</pre></details>
            <div className="dialog-actions">
              <EvidenceDownloadButton evidence={focusedEvidence} />
              {isAdmin && focusedEvidence.storage_status === "active" && (
                <button
                  className="button danger-outline"
                  type="button"
                  onClick={() => {
                    const target = focusedEvidence;
                    setFocusedEvidence(null);
                    setDeleteDialog({ type: "single", file: target });
                  }}
                >
                  <Trash2 size={15} />Delete Payload
                </button>
              )}
              <button className="button ghost" onClick={() => setFocusedEvidence(null)}>Close</button>
            </div>
          </section>
        </div>
      )}
    </AppLayout>
  );
}
