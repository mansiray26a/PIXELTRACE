import { useEffect, useMemo, useState } from "react";
import { Download, FilePlus2, FileText, Lock, Search, Trash2, X } from "lucide-react";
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

const PAGE_SIZE = 20;

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

export default function ReportsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [reports, setReports] = useState([]);
  const [allTotal, setAllTotal] = useState(0);
  const [sessions, setSessions] = useState([]);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("newest");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const selection = useRecordSelection();

  const loadData = async (searchTerm = search) => {
    setLoading(true);
    try {
      const [reportsResponse, sessionsResponse] = await Promise.all([
        api.get("/api/reports", { params: { search: searchTerm } }),
        api.get("/api/analysis"),
      ]);
      setReports(reportsResponse.data.items);
      setAllTotal(reportsResponse.data.all_total);
      setSessions(sessionsResponse.data);
      setSelectedSessionId(current => {
        if (current && sessionsResponse.data.some(s => String(s.id) === String(current))) return current;
        return sessionsResponse.data[0] ? String(sessionsResponse.data[0].id) : "";
      });
      selection.clear();
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not load reports. Check the backend connection.",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => loadData(search), 150);
    return () => window.clearTimeout(timer);
  }, [search]);

  const sortedReports = useMemo(() => {
    const list = [...reports];
    list.sort((a, b) => {
      if (sortBy === "oldest") return new Date(a.created_at) - new Date(b.created_at);
      if (sortBy === "title") return a.title.localeCompare(b.title);
      if (sortBy === "files") return b.total_evidence_files - a.total_evidence_files;
      return new Date(b.created_at) - new Date(a.created_at);
    });
    return list;
  }, [reports, sortBy]);

  const pageCount = Math.max(1, Math.ceil(sortedReports.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageReports = sortedReports.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pageIds = pageReports.map(r => r.id);
  const { allPageSelected, partiallyPageSelected } = selection.getPageState(pageIds);

  const generateReport = async (event) => {
    event?.preventDefault();
    if (!selectedSessionId) {
      setNotice({ type: "error", message: "Run an analysis session before generating a report." });
      return;
    }
    setGenerating(true);
    setNotice(null);
    try {
      const { data } = await api.post("/api/reports/generate", {
        analysis_id: Number(selectedSessionId),
        title: customTitle.trim() || null,
      });
      setCustomTitle("");
      await loadData(search);
      notifyDataChanged("reports");
      setNotice({ type: "success", message: `Report #${data.id} created for Analysis #${data.analysis_id}.` });
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not generate report.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const downloadPdf = async (report) => {
    setDownloadingId(report.id);
    setNotice(null);
    try {
      const { data } = await api.get(`/api/reports/saved/${report.id}/download`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pixeltrace-report-${report.id}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      let detail = "Could not download this PDF report.";
      if (requestError.response?.data instanceof Blob) {
        try {
          const parsed = JSON.parse(await requestError.response.data.text());
          detail = parsed.detail || detail;
        } catch { /* fallback message */ }
      } else if (requestError.response?.data?.detail) {
        detail = requestError.response.data.detail;
      }
      setNotice({ type: "error", message: detail });
    } finally {
      setDownloadingId(null);
    }
  };

  const exportSelectedCsv = () => {
    const selectedRows = sortedReports.filter(report => selection.has(report.id));
    if (!selectedRows.length) return;
    const csvRows = [
      ["Report ID", "Title", "Analysis ID", "Evidence Files", "Exact Pairs", "Near Pairs", "Generated By", "Created UTC"],
      ...selectedRows.map(r => [
        r.id, r.title, r.analysis_id ?? "Deleted", r.total_evidence_files,
        r.exact_duplicate_count, r.near_duplicate_count, r.generated_by, r.created_at,
      ]),
    ];
    const csv = csvRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "pixeltrace-reports.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const confirmDelete = async () => {
    if (!deleteDialog) return;
    setBusy(true);
    setNotice(null);
    try {
      let response;
      if (deleteDialog.type === "single") {
        response = await api.delete(`/api/reports/${deleteDialog.report.id}`, {
          data: { confirm_deletion: true },
        });
      } else if (deleteDialog.type === "selected") {
        response = await api.delete("/api/reports/selected", {
          data: { report_ids: selection.toArray(), confirm_deletion: true },
        });
      } else {
        response = await api.delete("/api/reports", {
          data: {
            confirm_deletion: true,
            search: deleteDialog.type === "filtered" ? search.trim() : "",
          },
        });
      }
      setDeleteDialog(null);
      selection.clear();
      await loadData(search);
      notifyDataChanged("reports");
      setNotice({
        type: "success",
        message: `${response.data.deleted} report(s) deleted. Analysis sessions and original evidence files remain preserved.`,
      });
    } catch (requestError) {
      setDeleteDialog(null);
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the selected report(s).",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout>
      <PageTitle
        eyebrow="REPORTING / DOCUMENTATION"
        title="Reports"
        description="Generate, download, and manage persisted PDF forensic reports from completed analysis sessions."
        action={isAdmin && (
          <div className="page-title-actions-group">
            {search.trim() && sortedReports.length > 0 && (
              <button className="button danger-outline compact" disabled={busy} onClick={() => setDeleteDialog({ type: "filtered" })}>
                <Trash2 size={14} />Delete Filtered ({sortedReports.length})
              </button>
            )}
            <button className="button danger-outline compact" disabled={!allTotal || busy} onClick={() => setDeleteDialog({ type: "all" })}>
              <Trash2 size={14} />Delete All ({allTotal})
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

      <form className="panel report-generator-card" onSubmit={generateReport}>
        <div className="report-generator-icon"><FileText size={26} /></div>
        <div className="report-generator-fields">
          <label>
            <span>Analysis session</span>
            <select
              value={selectedSessionId}
              disabled={!sessions.length || generating}
              onChange={event => setSelectedSessionId(event.target.value)}
            >
              {sessions.length ? sessions.map((session, idx) => (
                <option key={session.id} value={session.id}>
                  Analysis #{session.id}{idx === 0 ? " · Latest" : ""} ({session.total_evidence_files ?? session.total_images} files, {session.exact_duplicate_count} exact, {session.near_duplicate_count} near)
                </option>
              )) : <option value="">No analysis sessions available</option>}
            </select>
          </label>
          <label>
            <span>Report title (optional)</span>
            <input
              type="text"
              maxLength={255}
              value={customTitle}
              onChange={event => setCustomTitle(event.target.value)}
              placeholder="e.g., Case 2026-04 Duplicate Findings"
              disabled={generating}
            />
          </label>
        </div>
        <button className="button primary" type="submit" disabled={!selectedSessionId || generating}>
          <FilePlus2 size={16} />{generating ? "Generating…" : "Generate Report"}
        </button>
      </form>

      <section className="panel reports-list-panel">
        <div className="evidence-filter-row reports-toolbar">
          <label className="search">
            <Search size={15} />
            <input
              aria-label="Search reports"
              value={search}
              onChange={event => {
                setSearch(event.target.value);
                setPage(0);
              }}
              placeholder="Search report title, algorithm, or author..."
            />
          </label>
          <label className="evidence-filter-select">
            <span>Sort by</span>
            <select value={sortBy} onChange={event => setSortBy(event.target.value)}>
              <option value="newest">Most recent</option>
              <option value="oldest">Oldest first</option>
              <option value="title">Title</option>
              <option value="files">Evidence count</option>
            </select>
          </label>
          {isAdmin && sortedReports.length > 0 && sortedReports.length <= 500 && (
            <button
              className="button ghost compact"
              type="button"
              disabled={busy || (selection.selectedCount === sortedReports.length && sortedReports.every(r => selection.has(r.id)))}
              onClick={() => selection.selectAll(sortedReports.map(r => r.id))}
            >
              Select Filtered ({sortedReports.length})
            </button>
          )}
        </div>

        {isAdmin && (
          <BulkActionToolbar
            selectedCount={selection.selectedCount}
            recordLabel="report"
            onDeleteSelected={() => setDeleteDialog({ type: "selected" })}
            deleteDisabled={selection.selectedCount > 500}
            warning={selection.selectedCount > 500 ? "Select up to 500 reports per batch." : ""}
            onExportSelected={exportSelectedCsv}
            exportLabel="Export CSV"
            onClear={selection.clear}
            busy={busy}
          />
        )}

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {isAdmin && (
                  <th className="checkbox-col">
                    <SelectAllCheckbox
                      checked={allPageSelected}
                      indeterminate={partiallyPageSelected}
                      disabled={!pageIds.length}
                      onChange={() => selection.togglePage(pageIds)}
                      label="Select all reports on this page"
                    />
                  </th>
                )}
                <th>Report</th>
                <th>Analysis</th>
                <th>Findings</th>
                <th>Generated By</th>
                <th>Created (IST)</th>
                <th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageReports.map(report => (
                <tr key={report.id} className={selection.has(report.id) ? "row-selected" : ""}>
                  {isAdmin && (
                    <td className="checkbox-col">
                      <input
                        className="history-checkbox"
                        type="checkbox"
                        aria-label={`Select report ${report.id}`}
                        checked={selection.has(report.id)}
                        onChange={() => selection.toggle(report.id)}
                      />
                    </td>
                  )}
                  <td>
                    <span className="evidence-identifier">RPT-{String(report.id).padStart(5, "0")}</span>
                    <strong className="evidence-filename">{report.title}</strong>
                  </td>
                  <td>
                    {report.analysis_id ? (
                      <span className={`badge ${report.analysis_available ? "analysis-completed" : "evidence-deleted"}`}>
                        Analysis #{report.analysis_id}{!report.analysis_available ? " (deleted)" : ""}
                      </span>
                    ) : (
                      <span className="badge evidence-deleted">Session deleted</span>
                    )}
                  </td>
                  <td>
                    <small>{report.total_evidence_files} files · {report.exact_duplicate_count} exact · {report.near_duplicate_count} near</small>
                  </td>
                  <td>{report.generated_by}</td>
                  <td>{formatTimestamp(report.created_at)}</td>
                  <td className="actions-col">
                    <div className="evidence-row-actions">
                      <button
                        className="button ghost compact"
                        type="button"
                        disabled={!report.analysis_available || downloadingId === report.id}
                        title={!report.analysis_available ? "Source analysis session was deleted" : "Download PDF report"}
                        onClick={() => downloadPdf(report)}
                      >
                        <Download size={14} />{downloadingId === report.id ? "Preparing…" : "PDF"}
                      </button>
                      <button
                        className="button danger-outline compact"
                        type="button"
                        disabled={!isAdmin || busy}
                        title={!isAdmin ? "Administrator permission required to delete reports" : `Delete report ${report.id}`}
                        aria-label={`Delete report ${report.id}`}
                        onClick={() => isAdmin && setDeleteDialog({ type: "single", report })}
                      >
                        {isAdmin ? <Trash2 size={14} /> : <Lock size={14} />}Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!sortedReports.length && (
          <div className="empty">
            {loading ? "Loading generated reports…" : "No reports generated yet. Select an analysis session above and click Generate Report."}
          </div>
        )}

        <RecordTablePagination
          total={sortedReports.length}
          page={currentPage}
          pageSize={PAGE_SIZE}
          loading={loading}
          label="reports"
          onPageChange={setPage}
        />
      </section>

      <ConfirmDialog
        open={Boolean(deleteDialog && isAdmin)}
        title={
          deleteDialog?.type === "single"
            ? `Delete report "${deleteDialog.report.title}"?`
            : deleteDialog?.type === "all"
              ? "Delete all reports?"
              : deleteDialog?.type === "filtered"
                ? "Delete filtered reports?"
                : "Delete selected reports?"
        }
        affectedCount={
          deleteDialog?.type === "single"
            ? 1
            : deleteDialog?.type === "all"
              ? allTotal
              : deleteDialog?.type === "filtered"
                ? sortedReports.length
                : selection.selectedCount
        }
        affectedLabel="report"
        description="Deleting reports removes only the generated report records. Underlying analysis sessions, original evidence files, SHA-256 hashes, and audit logs remain untouched."
        busy={busy}
        onCancel={() => setDeleteDialog(null)}
        onConfirm={confirmDelete}
      />
    </AppLayout>
  );
}
