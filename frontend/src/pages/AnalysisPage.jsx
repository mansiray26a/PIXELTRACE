import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight, CheckCircle2, ChevronDown, Fingerprint, Lock, Search, Trash2, X, XCircle,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import AdminDeleteNotice from "../components/AdminDeleteNotice";
import BulkActionToolbar from "../components/BulkActionToolbar";
import ConfirmDialog from "../components/ConfirmDialog";
import DuplicateReviewControls from "../components/DuplicateReviewControls";
import OriginalCopyAnalysis from "../components/OriginalCopyAnalysis";
import PageTitle from "../components/PageTitle";
import RecordTablePagination from "../components/RecordTablePagination";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import useRecordSelection from "../hooks/useRecordSelection";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";
import { notifyDataChanged } from "../utils/workspaceEvents";

const RESULTS_PAGE_SIZE = 20;
const HISTORY_PAGE_SIZE = 20;

function csvCell(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

function clusterKey(members) {
  return members.slice().sort((a, b) => a - b).join("-");
}

export default function AnalysisPage() {
  const { user } = useAuth();
  const location = useLocation();
  const isAdmin = user?.role === "admin";
  const [analysis, setAnalysis] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [files, setFiles] = useState([]);
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [showHistory, setShowHistory] = useState(location.hash === "#analysis-history");
  const [dialogAction, setDialogAction] = useState(null);
  const [resultDeleteDialog, setResultDeleteDialog] = useState(null);
  const [resultDeleteBusy, setResultDeleteBusy] = useState(false);
  const [clusterDeleteDialog, setClusterDeleteDialog] = useState(null);
  const [clusterDeleteBusy, setClusterDeleteBusy] = useState(false);
  const [bulkReviewDialog, setBulkReviewDialog] = useState(null);
  const [bulkReviewNotes, setBulkReviewNotes] = useState("");
  const [bulkReviewBusy, setBulkReviewBusy] = useState(false);
  const [resultSearch, setResultSearch] = useState("");
  const [resultSort, setResultSort] = useState("similarity");
  const [resultPage, setResultPage] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historyPage, setHistoryPage] = useState(0);

  const resultSelection = useRecordSelection();
  const clusterSelection = useRecordSelection();
  const historySelection = useRecordSelection();

  const refreshAnalyses = async (preferredId = null) => {
    const { data: nextSessions } = await api.get("/api/analysis");
    setSessions(nextSessions);
    const targetId = preferredId && nextSessions.some(s => s.id === preferredId)
      ? preferredId
      : nextSessions[0]?.id;
    if (targetId) {
      const { data } = await api.get(`/api/analysis/${targetId}`);
      setAnalysis(data);
    } else {
      setAnalysis(null);
    }
    historySelection.prune(new Set(nextSessions.map(s => s.id)));
    return nextSessions;
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const fileResponse = await api.get("/api/files");
        setFiles(fileResponse.data);
        setSelectedEvidenceIds(new Set(fileResponse.data.map(file => file.id)));
        await refreshAnalyses();
      } catch {
        setError("Could not load evidence and analysis history. Check the backend connection.");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const fileMap = useMemo(() => new Map(files.map(file => [file.id, file])), [files]);
  const fileById = id => fileMap.get(id);

  const activeResultView = {
    "exact-duplicates": "exact",
    "near-duplicates": "near",
    "comparison-workspace": "all",
    "review-queue": "pending",
    "confirmed-findings": "confirmed",
  }[location.hash.slice(1)] || "all";

  const resultViewLabels = {
    exact: "Exact Duplicate Findings",
    near: "Potential Near-Duplicate Findings",
    all: "Comparison Workspace",
    pending: "Review Queue",
    confirmed: "Confirmed Findings",
  };

  useEffect(() => {
    resultSelection.clear();
    clusterSelection.clear();
    setResultPage(0);
    const hash = location.hash.slice(1);
    if (hash === "analysis-history") setShowHistory(true);
    const targetId = ["evidence-clusters", "analysis-history"].includes(hash)
      ? hash
      : "analysis-results-panel";
    const timer = window.setTimeout(() => {
      document.getElementById(targetId)?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [location.hash, analysis?.id]);

  const run = async () => {
    if (!selectedEvidenceIds.size) {
      setNotice({ type: "error", message: "Select at least one available evidence file for analysis." });
      return;
    }
    setRunning(true);
    setError("");
    setNotice(null);
    try {
      const { data } = await api.post("/api/analysis/run", {
        hash_size: 8,
        near_duplicate_threshold: 10,
        evidence_ids: Array.from(selectedEvidenceIds),
      });
      await refreshAnalyses(data.id);
      notifyDataChanged("analysis");
      setNotice({
        type: "success",
        message: `Analysis #${data.id} completed for ${data.total_evidence_files ?? data.total_images} evidence file(s).`,
      });
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Analysis failed.",
      });
    } finally {
      setRunning(false);
    }
  };

  const toggleEvidence = id => {
    setSelectedEvidenceIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleReviewSaved = review => {
    setAnalysis(current => current ? {
      ...current,
      results: current.results.map(result => result.id === review.id ? { ...result, ...review } : result),
    } : current);
    notifyDataChanged("review");
  };

  const submitBulkReview = async () => {
    if (!bulkReviewDialog || !analysis) return;
    if (bulkReviewNotes.trim().length < 5) {
      setNotice({ type: "error", message: "Add at least five characters of review notes." });
      return;
    }
    setBulkReviewBusy(true);
    setNotice(null);
    try {
      const { data } = await api.patch(`/api/analysis/${analysis.id}/results/review/bulk`, {
        result_ids: resultSelection.toArray(),
        decision: bulkReviewDialog.decision,
        notes: bulkReviewNotes.trim(),
      });
      setBulkReviewDialog(null);
      setBulkReviewNotes("");
      resultSelection.clear();
      await refreshAnalyses(analysis.id);
      notifyDataChanged("review");
      setNotice({
        type: "success",
        message: `Updated ${data.updated} finding(s) as ${bulkReviewDialog.decision === "confirmed_duplicate" ? "confirmed duplicate" : "not duplicate"}.`,
      });
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not complete bulk review.",
      });
    } finally {
      setBulkReviewBusy(false);
    }
  };

  const deleteConfirmed = async () => {
    if (!dialogAction) return;
    setDeleting(true);
    setNotice(null);
    try {
      let response;
      if (dialogAction.type === "selected") {
        response = await api.delete("/api/analysis/selected", {
          data: { analysis_ids: historySelection.toArray(), confirm_deletion: true },
        });
      } else if (dialogAction.type === "previous") {
        response = await api.delete("/api/analysis/previous", { data: { confirm_deletion: true } });
      } else if (dialogAction.type === "all") {
        response = await api.delete("/api/analysis", { data: { confirm_deletion: true } });
      } else {
        response = await api.delete(`/api/analysis/${dialogAction.analysisId}`, {
          data: { confirm_deletion: true },
        });
      }
      setDialogAction(null);
      historySelection.clear();
      await refreshAnalyses();
      notifyDataChanged("analysis");
      setNotice({
        type: "success",
        message: `${response.data.deleted_sessions} analysis session(s) and ${response.data.deleted_results} result(s) deleted. Evidence files, SHA-256 records, and audit logs were retained.`,
      });
    } catch (requestError) {
      setDialogAction(null);
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the selected analysis sessions.",
      });
    } finally {
      setDeleting(false);
    }
  };

  const deleteSimilarityResults = async () => {
    if (!resultDeleteDialog || !analysis) return;
    setResultDeleteBusy(true);
    setNotice(null);
    try {
      let response;
      if (resultDeleteDialog.type === "single") {
        response = await api.delete(`/api/analysis/${analysis.id}/results/${resultDeleteDialog.result.id}`, {
          data: { confirm_deletion: true },
        });
      } else if (resultDeleteDialog.type === "selected" || resultDeleteDialog.type === "matching") {
        response = await api.delete(`/api/analysis/${analysis.id}/results/selected`, {
          data: {
            result_ids: resultDeleteDialog.type === "matching"
              ? resultDeleteDialog.resultIds
              : resultSelection.toArray(),
            confirm_deletion: true,
          },
        });
      } else {
        response = await api.delete(`/api/analysis/${analysis.id}/results`, {
          data: { classification: resultDeleteDialog.classification || null, confirm_deletion: true },
        });
      }
      setResultDeleteDialog(null);
      resultSelection.clear();
      await refreshAnalyses(analysis.id);
      notifyDataChanged("analysis");
      setNotice({
        type: "success",
        message: `${response.data.deleted_results} finding(s) removed from Analysis #${analysis.id}. Original evidence files and lifetime pair history were preserved.`,
      });
    } catch (requestError) {
      setResultDeleteDialog(null);
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the selected analysis findings.",
      });
    } finally {
      setResultDeleteBusy(false);
    }
  };

  const deleteClusters = async () => {
    if (!clusterDeleteDialog || !analysis) return;
    setClusterDeleteBusy(true);
    setNotice(null);
    try {
      let response;
      if (clusterDeleteDialog.type === "all") {
        response = await api.delete(`/api/analysis/${analysis.id}/clusters`, {
          data: { confirm_deletion: true },
        });
      } else {
        response = await api.delete(`/api/analysis/${analysis.id}/clusters/selected`, {
          data: {
            clusters: clusterDeleteDialog.clusters,
            confirm_deletion: true,
          },
        });
      }
      setClusterDeleteDialog(null);
      clusterSelection.clear();
      await refreshAnalyses(analysis.id);
      notifyDataChanged("analysis");
      setNotice({
        type: "success",
        message: `${response.data.deleted_clusters} cluster(s) (${response.data.deleted_results} relationship(s)) removed. Original evidence files remain preserved.`,
      });
    } catch (requestError) {
      setClusterDeleteDialog(null);
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the selected cluster(s).",
      });
    } finally {
      setClusterDeleteBusy(false);
    }
  };

  // Filtered & sorted findings
  const visibleResults = useMemo(() => {
    const query = resultSearch.trim().toLowerCase();
    return (analysis?.results || [])
      .filter(result => {
        if (activeResultView === "exact") return result.classification === "exact_duplicate";
        if (activeResultView === "near") return result.classification === "potential_near_duplicate";
        if (activeResultView === "pending") return !result.reviewed;
        if (activeResultView === "confirmed") return result.review_decision === "confirmed_duplicate";
        return true;
      })
      .filter(result => {
        if (!query) return true;
        const nameA = (fileById(result.evidence_a_id)?.original_name || "").toLowerCase();
        const nameB = (fileById(result.evidence_b_id)?.original_name || "").toLowerCase();
        return nameA.includes(query)
          || nameB.includes(query)
          || String(result.id).includes(query)
          || result.classification.toLowerCase().includes(query);
      })
      .sort((a, b) => {
        if (resultSort === "distance") return (a.hamming_distance ?? 999) - (b.hamming_distance ?? 999);
        if (resultSort === "id") return b.id - a.id;
        return (b.similarity_percent ?? 0) - (a.similarity_percent ?? 0);
      });
  }, [analysis?.results, activeResultView, resultSearch, resultSort, fileMap]);

  const resultPageCount = Math.max(1, Math.ceil(visibleResults.length / RESULTS_PAGE_SIZE));
  const currentResultPage = Math.min(resultPage, resultPageCount - 1);
  const pageResults = visibleResults.slice(
    currentResultPage * RESULTS_PAGE_SIZE,
    (currentResultPage + 1) * RESULTS_PAGE_SIZE,
  );
  const pageResultIds = pageResults.map(r => r.id);
  const resultPageState = resultSelection.getPageState(pageResultIds);

  const exportSelectedResults = () => {
    const selectedRows = visibleResults.filter(r => resultSelection.has(r.id));
    if (!selectedRows.length) return;
    const csvRows = [
      ["Finding ID", "Analysis ID", "Classification", "Evidence A", "Evidence B", "Similarity %", "Hamming Distance", "Reviewed", "Decision"],
      ...selectedRows.map(r => [
        r.id,
        analysis.id,
        r.classification,
        fileById(r.evidence_a_id)?.original_name || `Evidence #${r.evidence_a_id}`,
        fileById(r.evidence_b_id)?.original_name || `Evidence #${r.evidence_b_id}`,
        r.similarity_percent ?? "",
        r.hamming_distance ?? "",
        r.reviewed ? "Yes" : "No",
        r.review_decision || "",
      ]),
    ];
    const csv = csvRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `pixeltrace-analysis-${analysis.id}-findings.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  // Clusters with stable keys
  const clusterEntries = useMemo(
    () => (analysis?.clusters || []).map((members, index) => ({
      key: clusterKey(members),
      index,
      members,
    })),
    [analysis?.clusters],
  );
  const clusterKeys = clusterEntries.map(c => c.key);
  const clusterPageState = clusterSelection.getPageState(clusterKeys);

  // Filtered analysis history sessions (ALL sessions, latest marked!)
  const previousSessions = sessions.slice(1);
  const filteredSessions = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(s => String(s.id).includes(q) || s.status.toLowerCase().includes(q));
  }, [sessions, historySearch]);
  const historyPageCount = Math.max(1, Math.ceil(filteredSessions.length / HISTORY_PAGE_SIZE));
  const currentHistoryPage = Math.min(historyPage, historyPageCount - 1);
  const pageSessions = filteredSessions.slice(
    currentHistoryPage * HISTORY_PAGE_SIZE,
    (currentHistoryPage + 1) * HISTORY_PAGE_SIZE,
  );
  const pageSessionIds = pageSessions.map(s => s.id);
  const historyPageState = historySelection.getPageState(pageSessionIds);

  const exportSelectedSessions = () => {
    const selectedRows = sessions.filter(s => historySelection.has(s.id));
    if (!selectedRows.length) return;
    const csvRows = [
      ["Analysis ID", "Status", "Evidence Files", "Exact Pairs", "Near Pairs", "Avg Similarity %", "Completed UTC"],
      ...selectedRows.map(s => [
        s.id, s.status, s.total_evidence_files ?? s.total_images,
        s.exact_duplicate_count, s.near_duplicate_count,
        s.average_similarity_percent ?? "", s.completed_at || s.created_at,
      ]),
    ];
    const csv = csvRows.map(row => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "pixeltrace-analysis-history.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const hasSelectedConfirmed = visibleResults.some(
    r => resultSelection.has(r.id) && r.review_decision === "confirmed_duplicate",
  );
  const isDeletingConfirmed = activeResultView === "confirmed"
    || resultDeleteDialog?.result?.review_decision === "confirmed_duplicate"
    || (resultDeleteDialog?.type === "selected" && hasSelectedConfirmed);

  const visibleDeletionUsesIds = !["exact", "near", "all"].includes(activeResultView) || Boolean(resultSearch.trim());

  const similarities = (analysis?.results || [])
    .map(result => result.similarity_percent)
    .filter(value => value !== null && value !== undefined);
  const averageSimilarity = similarities.length
    ? (similarities.reduce((sum, value) => sum + value, 0) / similarities.length).toFixed(2)
    : null;

  return (
    <AppLayout>
      <PageTitle
        eyebrow="ANALYSIS / PAIRWISE COMPARISON"
        title="Run Analysis"
        description="Select active evidence, run exact and perceptual comparisons, manage findings, clusters, and analysis history."
        action={
          <button className="button primary" onClick={run} disabled={loading || running}>
            <Fingerprint size={17} />{running ? "Analyzing..." : "Run New Analysis"}
          </button>
        }
      />
      {error && <div className="status-message" role="alert">{error}</div>}
      <AdminDeleteNotice />
      {notice && (
        <div className={`history-notice ${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>
          <span>{notice.message}</span>
          <button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15} /></button>
        </div>
      )}

      {loading ? <div className="panel empty">Loading evidence and analysis history...</div> : <>
        <section className="panel analysis-input-panel">
          <div className="analysis-section-heading">
            <div>
              <h3>Evidence for new analysis</h3>
              <p>Select uploaded evidence files. Images receive pHash comparison; other file types are checked for exact SHA-256 matches only.</p>
            </div>
            <span className="muted">{selectedEvidenceIds.size} of {files.length} selected</span>
          </div>
          <div className="selection-actions analysis-selection-actions">
            <button className="button ghost compact" disabled={!files.length || selectedEvidenceIds.size === files.length} onClick={() => setSelectedEvidenceIds(new Set(files.map(file => file.id)))}>Select All Files</button>
            <button className="button ghost compact" disabled={!selectedEvidenceIds.size} onClick={() => setSelectedEvidenceIds(new Set())}>Clear Selection</button>
          </div>
          {files.length ? (
            <div className="analysis-evidence-list">
              {files.map(file => (
                <label className="analysis-evidence-row" key={file.id}>
                  <input
                    className="history-checkbox"
                    type="checkbox"
                    checked={selectedEvidenceIds.has(file.id)}
                    onChange={() => toggleEvidence(file.id)}
                  />
                  <span>
                    <strong>{file.original_name}</strong>
                    <small>Evidence #{file.id} · {file.format ? "image pHash enabled" : "exact-only"} · uploaded {formatTimestamp(file.created_at)}</small>
                  </span>
                </label>
              ))}
            </div>
          ) : <div className="empty">Upload evidence files to select them for analysis.</div>}
        </section>

        {!analysis ? (
          <div className="panel empty-state">
            <Fingerprint size={42} />
            <h3>No analysis session available</h3>
            <p>Choose evidence above and run a new analysis to compare exact and perceptual matches.</p>
          </div>
        ) : <>
          <section className="analysis-session-heading panel">
            <div>
              <span className="eyebrow">ACTIVE ANALYSIS SESSION</span>
              <h2>Analysis #{analysis.id}</h2>
              <p>{formatTimestamp(analysis.completed_at || analysis.created_at)} · {analysis.algorithm}</p>
            </div>
            <div className="session-selector-actions">
              {sessions.length > 1 && (
                <select
                  aria-label="Select analysis session"
                  value={analysis.id}
                  onChange={event => refreshAnalyses(Number(event.target.value))}
                >
                  {sessions.map((s, idx) => (
                    <option key={s.id} value={s.id}>
                      Analysis #{s.id}{idx === 0 ? " · Latest" : ""}
                    </option>
                  ))}
                </select>
              )}
              <span className={`badge analysis-${analysis.status}`}>{analysis.status.replaceAll("_", " ")}</span>
              {isAdmin && (
                <button
                  className="button danger-outline compact"
                  type="button"
                  disabled={deleting}
                  onClick={() => setDialogAction({ type: "single", analysisId: analysis.id })}
                >
                  <Trash2 size={14} />Delete Session
                </button>
              )}
            </div>
          </section>

          <section className="stat-grid">
            <div className="stat"><span>Evidence files analysed</span><strong>{analysis.total_evidence_files ?? analysis.total_images}</strong></div>
            <div className="stat"><span>Exact duplicate pairs</span><strong>{analysis.exact_duplicate_count}</strong></div>
            <div className="stat"><span>Potential near pairs</span><strong>{analysis.near_duplicate_count}</strong></div>
            <div className="stat"><span>Average similarity</span><strong>{averageSimilarity === null ? "—" : `${averageSimilarity}%`}</strong><small>Across detected pairs</small></div>
          </section>

          <section className="panel analysis-results-panel" id="analysis-results-panel">
            <div className="analysis-section-heading">
              <div>
                <h3>{resultViewLabels[activeResultView]}</h3>
                <p>Analysis #{analysis.id} · Threshold ≤ {analysis.near_duplicate_threshold} Hamming distance. Deleting a finding never deletes original evidence.</p>
              </div>
              {isAdmin && (
                <div className="page-title-actions-group">
                  <button
                    className="button danger-outline compact"
                    type="button"
                    disabled={!visibleResults.length || (visibleDeletionUsesIds && visibleResults.length > 500) || resultDeleteBusy}
                    onClick={() => setResultDeleteDialog({
                      type: visibleDeletionUsesIds ? "matching" : "classification",
                      classification: activeResultView === "exact" ? "exact_duplicate"
                        : activeResultView === "near" ? "potential_near_duplicate" : null,
                      resultIds: visibleResults.map(r => r.id),
                    })}
                  >
                    <Trash2 size={14} />
                    {resultSearch.trim()
                      ? `Delete Filtered (${visibleResults.length})`
                      : activeResultView === "exact"
                        ? `Delete All Exact (${visibleResults.length})`
                        : activeResultView === "near"
                          ? `Delete All Near (${visibleResults.length})`
                          : `Delete All Visible (${visibleResults.length})`}
                  </button>
                </div>
              )}
            </div>

            <nav className="result-view-tabs" aria-label="Analysis result views">
              <Link className={activeResultView === "all" ? "active" : ""} to="/analysis#comparison-workspace">All findings ({analysis.results.length})</Link>
              <Link className={activeResultView === "exact" ? "active" : ""} to="/analysis#exact-duplicates">Exact duplicates ({analysis.results.filter(r => r.classification === "exact_duplicate").length})</Link>
              <Link className={activeResultView === "near" ? "active" : ""} to="/analysis#near-duplicates">Near duplicates ({analysis.results.filter(r => r.classification === "potential_near_duplicate").length})</Link>
              <Link className={activeResultView === "pending" ? "active" : ""} to="/analysis#review-queue">Review queue ({analysis.results.filter(r => !r.reviewed).length})</Link>
              <Link className={activeResultView === "confirmed" ? "active" : ""} to="/analysis#confirmed-findings">Confirmed ({analysis.results.filter(r => r.review_decision === "confirmed_duplicate").length})</Link>
            </nav>

            <div className="evidence-filter-row results-filter-row">
              <label className="search">
                <Search size={15} />
                <input
                  aria-label="Search findings"
                  value={resultSearch}
                  onChange={event => { setResultSearch(event.target.value); setResultPage(0); }}
                  placeholder="Search evidence filename or finding ID..."
                />
              </label>
              <label className="evidence-filter-select">
                <span>Sort by</span>
                <select value={resultSort} onChange={event => setResultSort(event.target.value)}>
                  <option value="similarity">Highest similarity</option>
                  <option value="distance">Lowest distance</option>
                  <option value="id">Newest ID</option>
                </select>
              </label>
              <label className="inline-select-all">
                <SelectAllCheckbox
                  checked={resultPageState.allPageSelected}
                  indeterminate={resultPageState.partiallyPageSelected}
                  disabled={!pageResultIds.length}
                  onChange={() => resultSelection.togglePage(pageResultIds)}
                  label="Select all findings on this page"
                />
                <span>Select page ({pageResultIds.length})</span>
              </label>
              {visibleResults.length > 0 && visibleResults.length <= 500 && (
                <button
                  className="button ghost compact"
                  type="button"
                  onClick={() => resultSelection.selectAll(visibleResults.map(r => r.id))}
                  disabled={resultSelection.selectedCount === visibleResults.length && visibleResults.every(r => resultSelection.has(r.id))}
                >
                  Select all matching ({visibleResults.length})
                </button>
              )}
            </div>

            <BulkActionToolbar
              selectedCount={resultSelection.selectedCount}
              recordLabel="finding"
              onDeleteSelected={isAdmin ? () => setResultDeleteDialog({ type: "selected" }) : undefined}
              deleteDisabled={resultSelection.selectedCount > 500}
              warning={resultSelection.selectedCount > 500 ? "Select up to 500 findings per batch." : ""}
              onExportSelected={exportSelectedResults}
              exportLabel="Export CSV"
              onClear={resultSelection.clear}
              busy={resultDeleteBusy || bulkReviewBusy}
              extraActions={activeResultView === "pending" ? (
                <>
                  <button
                    className="button primary compact"
                    type="button"
                    disabled={bulkReviewBusy || resultSelection.selectedCount > 500}
                    onClick={() => { setBulkReviewNotes(""); setBulkReviewDialog({ decision: "confirmed_duplicate" }); }}
                  >
                    <CheckCircle2 size={14} />Confirm Selected
                  </button>
                  <button
                    className="button ghost compact"
                    type="button"
                    disabled={bulkReviewBusy || resultSelection.selectedCount > 500}
                    onClick={() => { setBulkReviewNotes(""); setBulkReviewDialog({ decision: "not_duplicate" }); }}
                  >
                    <XCircle size={14} />Mark Not Duplicate
                  </button>
                </>
              ) : null}
            />

            {!analysis.results.length ? (
              <div className="empty">No exact or potential near-duplicate pairs detected.</div>
            ) : !visibleResults.length ? (
              <div className="empty">No findings match this view or search filter.</div>
            ) : (
              <div className="result-list">
                {pageResults.map(result => {
                  const evidenceA = fileById(result.evidence_a_id);
                  const evidenceB = fileById(result.evidence_b_id);
                  return (
                    <div className={`result-row${resultSelection.has(result.id) ? " row-selected" : ""}`} key={result.id}>
                      <input
                        className="history-checkbox"
                        type="checkbox"
                        aria-label={`Select finding ${result.id}`}
                        checked={resultSelection.has(result.id)}
                        onChange={() => resultSelection.toggle(result.id)}
                      />
                      <span className={`badge ${result.classification}`}>{result.classification.replaceAll("_", " ")}</span>
                      <div>
                        <strong>{evidenceA?.original_name || `Evidence #${result.evidence_a_id}`}</strong>
                        <small>{evidenceA?.sha256 ? `${evidenceA.sha256.slice(0, 16)}...` : "SHA-256 unavailable"}</small>
                      </div>
                      <ArrowLeftRight size={16} />
                      <div>
                        <strong>{evidenceB?.original_name || `Evidence #${result.evidence_b_id}`}</strong>
                        <small>{evidenceB?.sha256 ? `${evidenceB.sha256.slice(0, 16)}...` : "SHA-256 unavailable"}</small>
                      </div>
                      <div className="score">
                        <strong>{result.similarity_percent ?? "—"}%</strong>
                        <small>{result.hamming_distance ?? "—"} distance</small>
                      </div>
                      <div className="result-row-actions">
                        <Link className="button ghost compact" to={`/comparison/${result.evidence_a_id}/${result.evidence_b_id}`}>Compare Original vs Copy</Link>
                        <button
                          className="button danger-outline compact"
                          type="button"
                          disabled={!isAdmin || resultDeleteBusy}
                          title={!isAdmin ? "Administrator permission required to delete findings" : `Delete finding ${result.id}`}
                          aria-label={`Delete finding ${result.id}`}
                          onClick={() => isAdmin && setResultDeleteDialog({ type: "single", result })}
                        >
                          {isAdmin ? <Trash2 size={14} /> : <Lock size={14} />}Delete
                        </button>
                      </div>
                      <DuplicateReviewControls analysisId={analysis.id} result={result} onReviewed={handleReviewSaved} />
                    </div>
                  );
                })}
              </div>
            )}

            <RecordTablePagination
              total={visibleResults.length}
              page={currentResultPage}
              pageSize={RESULTS_PAGE_SIZE}
              label="findings"
              onPageChange={setResultPage}
            />
          </section>

          <section className="panel analysis-clusters-panel" id="evidence-clusters">
            <div className="analysis-section-heading">
              <div>
                <h3>Evidence Clusters</h3>
                <p>Only recorded pairwise matches are grouped. Removing a cluster removes its pair associations while preserving all original evidence.</p>
              </div>
              <div className="page-title-actions-group">
                <span className="muted">{clusterEntries.length} cluster(s)</span>
                {isAdmin && (
                  <button
                    className="button danger-outline compact"
                    type="button"
                    disabled={!clusterEntries.length || clusterDeleteBusy}
                    onClick={() => setClusterDeleteDialog({ type: "all", count: clusterEntries.length })}
                  >
                    <Trash2 size={14} />Delete All Clusters ({clusterEntries.length})
                  </button>
                )}
              </div>
            </div>

            {isAdmin && clusterEntries.length > 0 && (
              <div className="cluster-selection-header">
                <label className="inline-select-all">
                  <SelectAllCheckbox
                    checked={clusterPageState.allPageSelected}
                    indeterminate={clusterPageState.partiallyPageSelected}
                    onChange={() => clusterSelection.togglePage(clusterKeys)}
                    label="Select all evidence clusters"
                  />
                  <span>Select all clusters ({clusterEntries.length})</span>
                </label>
              </div>
            )}

            {isAdmin && (
              <BulkActionToolbar
                selectedCount={clusterSelection.selectedCount}
                recordLabel="cluster"
                onDeleteSelected={() => setClusterDeleteDialog({
                  type: "selected",
                  clusters: clusterEntries
                    .filter(entry => clusterSelection.has(entry.key))
                    .map(entry => entry.members),
                  count: clusterSelection.selectedCount,
                })}
                onClear={clusterSelection.clear}
                busy={clusterDeleteBusy}
              />
            )}

            {clusterEntries.length ? (
              <div className="evidence-cluster-list">
                {clusterEntries.map(entry => {
                  const members = entry.members.map(fileById).filter(Boolean);
                  const clusterResults = analysis.results.filter(result =>
                    entry.members.includes(result.evidence_a_id)
                    && entry.members.includes(result.evidence_b_id)
                    && result.review_decision !== "not_duplicate",
                  );
                  return (
                    <article className={`evidence-cluster${clusterSelection.has(entry.key) ? " row-selected" : ""}`} key={`${analysis.id}-${entry.key}`}>
                      <header className="evidence-cluster-header">
                        <div className="evidence-cluster-title">
                          {isAdmin && (
                            <input
                              className="history-checkbox"
                              type="checkbox"
                              aria-label={`Select cluster ${entry.index + 1}`}
                              checked={clusterSelection.has(entry.key)}
                              onChange={() => clusterSelection.toggle(entry.key)}
                            />
                          )}
                          <h4>Cluster {entry.index + 1} · {entry.members.length} evidence file(s)</h4>
                        </div>
                        <button
                          className="button danger-outline compact"
                          type="button"
                          disabled={!isAdmin || clusterDeleteBusy}
                          title={!isAdmin ? "Administrator permission required to delete clusters" : `Delete cluster ${entry.index + 1}`}
                          aria-label={`Delete cluster ${entry.index + 1}`}
                          onClick={() => isAdmin && setClusterDeleteDialog({
                            type: "single",
                            clusters: [entry.members],
                            label: `Cluster ${entry.index + 1}`,
                            count: 1,
                          })}
                        >
                          {isAdmin ? <Trash2 size={14} /> : <Lock size={14} />}Delete Cluster
                        </button>
                      </header>
                      <div className="evidence-cluster-members">
                        {members.map(file => (
                          <div key={file.id}>
                            <strong>Evidence #{file.id} · {file.original_name}</strong>
                            <small>{file.format || "Opaque, exact-only"} · {(file.file_size / 1024).toFixed(1)} KB · SHA-256 {file.sha256.slice(0, 16)}…</small>
                          </div>
                        ))}
                      </div>
                      <div className="evidence-cluster-pairs">
                        {clusterResults.map(result => (
                          <div key={result.id}>
                            <span className={`badge ${result.classification}`}>{result.classification.replaceAll("_", " ")}</span>
                            <span>{result.similarity_percent ?? "—"}% similarity · {result.hamming_distance ?? "—"} Hamming distance</span>
                            <Link className="button ghost compact" to={`/comparison/${result.evidence_a_id}/${result.evidence_b_id}`}>Open comparison</Link>
                          </div>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : <div className="empty">No pairwise clusters remain in this session.</div>}
          </section>
        </>}

        <OriginalCopyAnalysis files={files} analysis={analysis} results={analysis?.results || []} />

        <section className="panel analysis-history-panel" id="analysis-history">
          <div className="analysis-section-heading">
            <div>
              <h3>Analysis History</h3>
              <p>All persisted analysis sessions. Deleting sessions removes derived results only — original evidence is always preserved.</p>
            </div>
            <div className="page-title-actions-group">
              {isAdmin && showHistory && sessions.length > 0 && (
                <>
                  {previousSessions.length > 0 && (
                    <button
                      className="button danger-outline compact"
                      disabled={deleting}
                      onClick={() => setDialogAction({ type: "previous" })}
                    >
                      <Trash2 size={14} />Delete Previous ({previousSessions.length})
                    </button>
                  )}
                  <button
                    className="button danger-outline compact"
                    disabled={deleting}
                    onClick={() => setDialogAction({ type: "all" })}
                  >
                    <Trash2 size={14} />Delete All ({sessions.length})
                  </button>
                </>
              )}
              <button className="button ghost compact" onClick={() => setShowHistory(value => !value)}>
                {showHistory ? "Collapse History" : `Show History (${sessions.length})`}
                <ChevronDown size={14} className={showHistory ? "chevron-open" : ""} />
              </button>
            </div>
          </div>

          {showHistory && <>
            <div className="evidence-filter-row results-filter-row">
              <label className="search">
                <Search size={15} />
                <input
                  aria-label="Search analysis history"
                  value={historySearch}
                  onChange={event => { setHistorySearch(event.target.value); setHistoryPage(0); }}
                  placeholder="Search by session ID or status..."
                />
              </label>
              {isAdmin && pageSessionIds.length > 0 && (
                <label className="inline-select-all">
                  <SelectAllCheckbox
                    checked={historyPageState.allPageSelected}
                    indeterminate={historyPageState.partiallyPageSelected}
                    onChange={() => historySelection.togglePage(pageSessionIds)}
                    label="Select all analysis sessions on this page"
                  />
                  <span>Select page ({pageSessionIds.length})</span>
                </label>
              )}
            </div>

            {isAdmin && (
              <BulkActionToolbar
                selectedCount={historySelection.selectedCount}
                recordLabel="analysis session"
                onDeleteSelected={() => setDialogAction({ type: "selected" })}
                onExportSelected={exportSelectedSessions}
                exportLabel="Export CSV"
                onClear={historySelection.clear}
                busy={deleting}
              />
            )}

            {pageSessions.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {isAdmin && (
                        <th className="checkbox-col">
                          <SelectAllCheckbox
                            checked={historyPageState.allPageSelected}
                            indeterminate={historyPageState.partiallyPageSelected}
                            onChange={() => historySelection.togglePage(pageSessionIds)}
                            label="Select all analysis sessions on this page"
                          />
                        </th>
                      )}
                      <th>Session</th>
                      <th>Status</th>
                      <th>Files</th>
                      <th>Exact Pairs</th>
                      <th>Near Pairs</th>
                      <th>Avg Similarity</th>
                      <th>Completed (IST)</th>
                      <th className="actions-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageSessions.map(session => (
                      <tr key={session.id} className={historySelection.has(session.id) ? "row-selected" : ""}>
                        {isAdmin && (
                          <td className="checkbox-col">
                            <input
                              className="history-checkbox"
                              type="checkbox"
                              aria-label={`Select analysis session ${session.id}`}
                              checked={historySelection.has(session.id)}
                              onChange={() => historySelection.toggle(session.id)}
                            />
                          </td>
                        )}
                        <td>
                          <strong>Analysis #{session.id}</strong>
                          {sessions[0]?.id === session.id && <span className="badge history-recorded inline-badge">Latest</span>}
                        </td>
                        <td><span className={`badge analysis-${session.status}`}>{session.status.replaceAll("_", " ")}</span></td>
                        <td>{session.total_evidence_files ?? session.total_images}</td>
                        <td>{session.exact_duplicate_count}</td>
                        <td>{session.near_duplicate_count}</td>
                        <td>{session.average_similarity_percent === null ? "—" : `${session.average_similarity_percent}%`}</td>
                        <td>{formatTimestamp(session.completed_at || session.created_at)}</td>
                        <td className="actions-col">
                          <div className="evidence-row-actions">
                            <button
                              className="button ghost compact"
                              type="button"
                              onClick={() => refreshAnalyses(session.id)}
                            >
                              Open
                            </button>
                            <button
                              className="button danger-outline compact"
                              type="button"
                              disabled={!isAdmin || deleting}
                              title={!isAdmin ? "Administrator permission required to delete analysis sessions" : `Delete analysis session ${session.id}`}
                              aria-label={`Delete analysis session ${session.id}`}
                              onClick={() => isAdmin && setDialogAction({ type: "single", analysisId: session.id })}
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
            ) : <div className="empty">No analysis sessions match this filter.</div>}

            <RecordTablePagination
              total={filteredSessions.length}
              page={currentHistoryPage}
              pageSize={HISTORY_PAGE_SIZE}
              label="sessions"
              onPageChange={setHistoryPage}
            />
          </>}
        </section>
      </>}

      <ConfirmDialog
        open={Boolean(dialogAction && isAdmin)}
        title={
          dialogAction?.type === "all"
            ? "Delete all analysis history?"
            : dialogAction?.type === "previous"
              ? "Delete all previous analysis sessions?"
              : dialogAction?.type === "single"
                ? `Delete Analysis #${dialogAction.analysisId}?`
                : "Delete selected analysis sessions?"
        }
        affectedCount={
          dialogAction?.type === "all"
            ? sessions.length
            : dialogAction?.type === "previous"
              ? previousSessions.length
              : dialogAction?.type === "single"
                ? 1
                : historySelection.selectedCount
        }
        affectedLabel="analysis session"
        description="This permanently removes the selected analysis session(s) and their pairwise results. Original evidence files, SHA-256 records, and audit logs remain preserved."
        busy={deleting}
        onCancel={() => setDialogAction(null)}
        onConfirm={deleteConfirmed}
      />

      <ConfirmDialog
        open={Boolean(resultDeleteDialog && isAdmin)}
        title={
          resultDeleteDialog?.type === "single"
            ? `Delete finding #${resultDeleteDialog.result.id}?`
            : resultDeleteDialog?.type === "selected"
              ? "Delete selected findings?"
              : "Delete matching findings?"
        }
        affectedCount={
          resultDeleteDialog?.type === "single"
            ? 1
            : resultDeleteDialog?.type === "selected"
              ? resultSelection.selectedCount
              : resultDeleteDialog?.resultIds?.length ?? visibleResults.length
        }
        affectedLabel="finding"
        description={`This removes comparison finding(s) from Analysis #${analysis?.id}. Original evidence files, SHA-256 records, and retained lifetime pair history remain untouched.${isDeletingConfirmed ? " This selection includes investigator-confirmed findings." : ""}`}
        requirePhrase={isDeletingConfirmed ? "DELETE CONFIRMED" : ""}
        busy={resultDeleteBusy}
        onCancel={() => setResultDeleteDialog(null)}
        onConfirm={deleteSimilarityResults}
      />

      <ConfirmDialog
        open={Boolean(clusterDeleteDialog && isAdmin)}
        title={
          clusterDeleteDialog?.type === "all"
            ? "Delete all evidence clusters?"
            : clusterDeleteDialog?.type === "single"
              ? `Delete ${clusterDeleteDialog.label}?`
              : "Delete selected evidence clusters?"
        }
        affectedCount={clusterDeleteDialog?.count ?? 0}
        affectedLabel="cluster"
        description={`This removes the pairwise cluster relationships inside Analysis #${analysis?.id}. Underlying original evidence files and SHA-256 records are NOT deleted.`}
        busy={clusterDeleteBusy}
        onCancel={() => setClusterDeleteDialog(null)}
        onConfirm={deleteClusters}
      />

      {bulkReviewDialog && (
        <div
          className="dialog-backdrop"
          role="presentation"
          onMouseDown={event => {
            if (event.target === event.currentTarget && !bulkReviewBusy) setBulkReviewDialog(null);
          }}
        >
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="bulk-review-title">
            <h2 id="bulk-review-title">
              {bulkReviewDialog.decision === "confirmed_duplicate"
                ? `Confirm ${resultSelection.selectedCount} finding(s) as duplicate?`
                : `Mark ${resultSelection.selectedCount} finding(s) as not duplicate?`}
            </h2>
            <p>Provide investigator review notes to record this bulk decision in the audit log. Original evidence files are never modified.</p>
            <label className="confirm-phrase-field">
              <span>Investigator review notes (min 5 characters)</span>
              <textarea
                rows={3}
                maxLength={4000}
                value={bulkReviewNotes}
                disabled={bulkReviewBusy}
                onChange={event => setBulkReviewNotes(event.target.value)}
                placeholder="Document the forensic basis for this batch review decision..."
              />
            </label>
            <div className="dialog-actions">
              <button className="button ghost" disabled={bulkReviewBusy} onClick={() => setBulkReviewDialog(null)}>Cancel</button>
              <button
                className="button primary"
                disabled={bulkReviewBusy || bulkReviewNotes.trim().length < 5}
                onClick={submitBulkReview}
              >
                {bulkReviewBusy ? "Saving…" : "Save Bulk Review"}
              </button>
            </div>
          </section>
        </div>
      )}
    </AppLayout>
  );
}
