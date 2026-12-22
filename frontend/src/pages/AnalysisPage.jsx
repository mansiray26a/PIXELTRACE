import { useEffect, useState } from "react";
import { ArrowLeftRight, ChevronDown, Fingerprint, Trash2, X } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import DuplicateReviewControls from "../components/DuplicateReviewControls";
import OriginalCopyAnalysis from "../components/OriginalCopyAnalysis";
import PageTitle from "../components/PageTitle";
import SelectAllCheckbox from "../components/SelectAllCheckbox";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

export default function AnalysisPage() {
  const { user } = useAuth();
  const location = useLocation();
  const isAdmin = user?.role === "admin";
  const [analysis, setAnalysis] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [files, setFiles] = useState([]);
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState(new Set());
  const [selectedAnalysisIds, setSelectedAnalysisIds] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [dialogAction, setDialogAction] = useState(null);
  const [selectedResultIds, setSelectedResultIds] = useState(new Set());
  const [resultDeleteDialog, setResultDeleteDialog] = useState(null);
  const [resultDeleteBusy, setResultDeleteBusy] = useState(false);

  const refreshAnalyses = async () => {
    const { data: nextSessions } = await api.get("/api/analysis");
    setSessions(nextSessions);
    if (nextSessions.length) {
      const { data } = await api.get(`/api/analysis/${nextSessions[0].id}`);
      setAnalysis(data);
    } else {
      setAnalysis(null);
    }
    const previousIds = new Set(nextSessions.slice(1).map(session => session.id));
    setSelectedAnalysisIds(current => new Set([...current].filter(id => previousIds.has(id))));
    return nextSessions;
  };

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [fileResponse] = await Promise.all([api.get("/api/files")]);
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
      await refreshAnalyses();
      setShowHistory(false);
      setNotice({ type: "success", message: `Analysis #${data.id} completed for ${data.total_evidence_files ?? data.total_images} evidence file(s).` });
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

  const toggleAnalysis = id => {
    setSelectedAnalysisIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const deleteConfirmed = async () => {
    if (!dialogAction) return;
    setDeleting(true);
    setNotice(null);
    try {
      let response;
      if (dialogAction.type === "selected") {
        response = await api.delete("/api/analysis/selected", {
          data: { analysis_ids: Array.from(selectedAnalysisIds), confirm_deletion: true },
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
      setSelectedAnalysisIds(new Set());
      try {
        await refreshAnalyses();
        setNotice({
          type: "success",
          message: `${response.data.deleted_sessions} analysis session(s) and ${response.data.deleted_results} result(s) deleted. Evidence files, SHA-256 records, and audit logs were retained.`,
        });
      } catch {
        setNotice({
          type: "error",
          message: "Deletion completed, but the analysis history could not be refreshed.",
        });
      }
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the selected analysis sessions.",
      });
    } finally {
      setDeleting(false);
    }
  };

  const previousSessions = sessions.slice(1);
  const allPreviousSelected = previousSessions.length > 0
    && previousSessions.every(session => selectedAnalysisIds.has(session.id));
  const similarities = (analysis?.results || [])
    .map(result => result.similarity_percent)
    .filter(value => value !== null && value !== undefined);
  const averageSimilarity = similarities.length
    ? (similarities.reduce((sum, value) => sum + value, 0) / similarities.length).toFixed(2)
    : null;
  const fileById = id => files.find(file => file.id === id);
  const handleReviewSaved = review => {
    setAnalysis(current => current ? {
      ...current,
      results: current.results.map(result => result.id === review.id ? { ...result, ...review } : result),
    } : current);
  };

  const activeResultView = {
    "exact-duplicates": "exact",
    "near-duplicates": "near",
    "comparison-workspace": "all",
    "review-queue": "pending",
    "confirmed-findings": "confirmed",
  }[location.hash.slice(1)] || "all";
  const resultViewLabels = {
    exact: "Exact duplicate findings",
    near: "Potential near-duplicate findings",
    all: "Comparison workspace",
    pending: "Review queue",
    confirmed: "Confirmed findings",
  };
  const visibleResults = (analysis?.results || []).filter(result => {
    if (activeResultView === "exact") return result.classification === "exact_duplicate";
    if (activeResultView === "near") return result.classification === "potential_near_duplicate";
    if (activeResultView === "pending") return !result.reviewed;
    if (activeResultView === "confirmed") return result.review_decision === "confirmed_duplicate";
    return true;
  });
  const selectedVisibleResults = visibleResults.filter(result => selectedResultIds.has(result.id));
  const allVisibleResultsSelected = visibleResults.length > 0
    && selectedVisibleResults.length === visibleResults.length;
  const someVisibleResultsSelected = selectedVisibleResults.length > 0 && !allVisibleResultsSelected;
  const visibleDeletionUsesIds = !["exact", "near", "all"].includes(activeResultView);

  useEffect(() => {
    setSelectedResultIds(new Set());
    const hash = location.hash.slice(1);
    const targetId = ["evidence-clusters", "analysis-history"].includes(hash)
      ? hash
      : "analysis-results-panel";
    const timer = window.setTimeout(() => {
      document.getElementById(targetId)?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [location.hash, analysis?.id]);

  const deleteSimilarityResults = async () => {
    if (!resultDeleteDialog || !analysis) return;
    setResultDeleteBusy(true);
    setNotice(null);
    try {
      const { data } = ["selected", "matching"].includes(resultDeleteDialog.type)
        ? await api.delete(`/api/analysis/${analysis.id}/results/selected`, {
          data: {
            result_ids: resultDeleteDialog.type === "matching"
              ? resultDeleteDialog.resultIds
              : Array.from(selectedResultIds),
            confirm_deletion: true,
          },
        })
        : await api.delete(`/api/analysis/${analysis.id}/results`, {
          data: { classification: resultDeleteDialog.classification || null, confirm_deletion: true },
        });
      setResultDeleteDialog(null);
      setSelectedResultIds(new Set());
      await refreshAnalyses();
      setNotice({
        type: "success",
        message: `${data.deleted_results} finding(s) removed from Analysis #${analysis.id}. Evidence files and retained lifetime pair records were preserved.`,
      });
    } catch (requestError) {
      setNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the selected analysis findings.",
      });
    } finally {
      setResultDeleteBusy(false);
    }
  };

  const toggleVisibleResults = () => {
    setSelectedResultIds(current => {
      const next = new Set(current);
      if (allVisibleResultsSelected) visibleResults.forEach(result => next.delete(result.id));
      else visibleResults.forEach(result => next.add(result.id));
      return next;
    });
  };

  const dialogCopy = dialogAction?.type === "all"
    ? {
      title: "Clear all analysis history?",
      body: "This permanently removes all analysis sessions and pairwise results. Original evidence, SHA-256 records, and audit logs will remain untouched.",
    }
    : dialogAction?.type === "previous"
      ? {
        title: "Delete all previous results?",
        body: "This removes every session except the latest analysis. Original evidence, SHA-256 records, and audit logs will remain untouched.",
      }
      : {
        title: dialogAction?.type === "single"
          ? `Delete analysis #${dialogAction.analysisId}?`
          : `Delete ${selectedAnalysisIds.size} selected session(s)?`,
        body: "The selected analysis sessions and their pairwise results will be removed. Original evidence files, SHA-256 records, and audit logs will be preserved.",
      };

  return (
    <AppLayout>
      <PageTitle eyebrow="ANALYSIS / PAIRWISE COMPARISON" title="Run Analysis"
        description="Select active evidence, run exact and perceptual comparisons, and record investigator review decisions."
        action={<button className="button primary" onClick={run} disabled={loading || running}><Fingerprint size={17} />{running ? "Analyzing..." : "Run New Analysis"}</button>} />
      {error && <div className="status-message" role="alert">{error}</div>}
      {notice && <div className={`history-notice ${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>
        <span>{notice.message}</span>
        <button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={15} /></button>
      </div>}
      {loading ? <div className="panel empty">Loading evidence and analysis history...</div> : <>
        <section className="panel analysis-input-panel">
          <div className="analysis-section-heading">
            <div><h3>Evidence for new analysis</h3><p>Select uploaded evidence files. Images receive pHash comparison; other file types are checked for exact SHA-256 matches only.</p></div>
            <span className="muted">{selectedEvidenceIds.size} of {files.length} selected</span>
          </div>
          <div className="selection-actions analysis-selection-actions">
            <button className="button ghost compact" disabled={!files.length || selectedEvidenceIds.size === files.length} onClick={() => setSelectedEvidenceIds(new Set(files.map(file => file.id)))}>Select All Images</button>
            <button className="button ghost compact" disabled={!selectedEvidenceIds.size} onClick={() => setSelectedEvidenceIds(new Set())}>Deselect All Images</button>
          </div>
          {files.length ? <div className="analysis-evidence-list">
            {files.map(file => (
              <label className="analysis-evidence-row" key={file.id}>
                <input
                  className="history-checkbox"
                  type="checkbox"
                  checked={selectedEvidenceIds.has(file.id)}
                  onChange={() => toggleEvidence(file.id)}
                />
                <span><strong>{file.original_name}</strong><small>Evidence #{file.id} · {file.format ? "image pHash enabled" : "exact-only"} · uploaded {formatTimestamp(file.created_at)}</small></span>
              </label>
            ))}
          </div> : <div className="empty">Upload evidence files to select them for analysis.</div>}
        </section>

        {!analysis ? <div className="panel empty-state"><Fingerprint size={42} /><h3>No analysis session available</h3><p>Choose evidence above and run a new analysis to compare exact and perceptual matches.</p></div> : <>
          <section className="analysis-session-heading panel">
            <div><span className="eyebrow">LATEST ANALYSIS</span><h2>Analysis #{analysis.id}</h2><p>{formatTimestamp(analysis.completed_at || analysis.created_at)}</p></div>
            <span className={`badge analysis-${analysis.status}`}>{analysis.status.replaceAll("_", " ")}</span>
          </section>
          <section className="stat-grid">
            <div className="stat"><span>Evidence files analysed</span><strong>{analysis.total_evidence_files ?? analysis.total_images}</strong></div>
            <div className="stat"><span>Exact duplicate pairs</span><strong>{analysis.exact_duplicate_count}</strong></div>
            <div className="stat"><span>Potential near pairs</span><strong>{analysis.near_duplicate_count}</strong></div>
            <div className="stat"><span>Average similarity</span><strong>{averageSimilarity === null ? "—" : `${averageSimilarity}%`}</strong><small>Across detected pairs</small></div>
          </section>
          <section className="panel analysis-results-panel" id="analysis-results-panel">
            <div className="analysis-section-heading">
              <div><h3>{resultViewLabels[activeResultView]}</h3><p>Analysis #{analysis.id} · Threshold ≤ {analysis.near_duplicate_threshold} Hamming distance · {analysis.algorithm}</p></div>
              {isAdmin && <button className="button danger-outline compact" onClick={() => setDialogAction({ type: "single", analysisId: analysis.id })}>Clear This Analysis</button>}
            </div>
            <nav className="result-view-tabs" aria-label="Analysis result views">
              <Link className={activeResultView === "all" ? "active" : ""} to="/analysis#comparison-workspace">All findings</Link>
              <Link className={activeResultView === "exact" ? "active" : ""} to="/analysis#exact-duplicates">Exact duplicates</Link>
              <Link className={activeResultView === "near" ? "active" : ""} to="/analysis#near-duplicates">Potential near duplicates</Link>
              <Link className={activeResultView === "pending" ? "active" : ""} to="/analysis#review-queue">Review queue</Link>
              <Link className={activeResultView === "confirmed" ? "active" : ""} to="/analysis#confirmed-findings">Confirmed</Link>
            </nav>
            {isAdmin && <div className="bulk-toolbar analysis-results-toolbar">
              <div className="bulk-selection">
                <SelectAllCheckbox
                  checked={allVisibleResultsSelected}
                  indeterminate={someVisibleResultsSelected}
                  disabled={!visibleResults.length}
                  onChange={toggleVisibleResults}
                  label="Select all visible findings"
                />
                <span>{selectedVisibleResults.length} of {visibleResults.length} visible selected</span>
                <button className="button ghost compact" disabled={!selectedResultIds.size} onClick={() => setSelectedResultIds(new Set())}>Deselect All</button>
              </div>
              <div className="bulk-actions">
                <button className="button danger-outline compact" disabled={!selectedResultIds.size || selectedResultIds.size > 500 || resultDeleteBusy} onClick={() => setResultDeleteDialog({ type: "selected" })}>
                  <Trash2 size={14} />Delete Selected
                </button>
                <button
                  className="button danger-outline compact"
                  disabled={!visibleResults.length || (visibleDeletionUsesIds && visibleResults.length > 500) || resultDeleteBusy}
                  title={visibleDeletionUsesIds && visibleResults.length > 500 ? "Select and delete findings in batches of 500 or fewer." : undefined}
                  onClick={() => setResultDeleteDialog({
                    type: ["exact", "near", "all"].includes(activeResultView) ? "classification" : "matching",
                    classification: activeResultView === "exact" ? "exact_duplicate"
                      : activeResultView === "near" ? "potential_near_duplicate" : null,
                    resultIds: visibleResults.map(result => result.id),
                  })}
                >
                  <Trash2 size={14} />Delete All Visible
                </button>
              </div>
            </div>}
            {!analysis.results.length ? <div className="empty">No exact or potential near-duplicate pairs detected.</div>
              : !visibleResults.length ? <div className="empty">No findings in this view.</div> :
              <div className="result-list">{visibleResults.map(result => {
                const evidenceA = fileById(result.evidence_a_id);
                const evidenceB = fileById(result.evidence_b_id);
                return (
                  <div className="result-row" key={result.id}>
                    {isAdmin && <input
                      className="history-checkbox"
                      type="checkbox"
                      aria-label={`Select finding ${result.id}`}
                      checked={selectedResultIds.has(result.id)}
                      onChange={() => setSelectedResultIds(current => {
                        const next = new Set(current);
                        if (next.has(result.id)) next.delete(result.id);
                        else next.add(result.id);
                        return next;
                      })}
                    />}
                    <span className={`badge ${result.classification}`}>{result.classification.replaceAll("_", " ")}</span>
                    <div><strong>{evidenceA?.original_name || `Evidence #${result.evidence_a_id}`}</strong><small>{evidenceA?.sha256 ? `${evidenceA.sha256.slice(0, 16)}...` : "SHA-256 unavailable"}</small></div>
                    <ArrowLeftRight size={16} />
                    <div><strong>{evidenceB?.original_name || `Evidence #${result.evidence_b_id}`}</strong><small>{evidenceB?.sha256 ? `${evidenceB.sha256.slice(0, 16)}...` : "SHA-256 unavailable"}</small></div>
                    <div className="score"><strong>{result.similarity_percent ?? "—"}%</strong><small>{result.hamming_distance ?? "—"} distance</small></div>
                    <Link className="button ghost" to={`/comparison/${result.evidence_a_id}/${result.evidence_b_id}`}>Compare</Link>
                    <DuplicateReviewControls analysisId={analysis.id} result={result} onReviewed={handleReviewSaved} />
                  </div>
                );
              })}</div>}
          </section>
          <section className="panel analysis-clusters-panel" id="evidence-clusters">
            <div className="analysis-section-heading">
              <div><h3>Evidence Clusters</h3><p>Only recorded pairwise matches are grouped. Dismissed comparisons are excluded; resemblance is not inferred transitively.</p></div>
              <span className="muted">{analysis.clusters?.length || 0} cluster(s)</span>
            </div>
            {analysis.clusters?.length ? <div className="evidence-cluster-list">
              {analysis.clusters.map((cluster, index) => {
                const members = cluster.map(fileById).filter(Boolean);
                const clusterResults = analysis.results.filter(result =>
                  cluster.includes(result.evidence_a_id)
                  && cluster.includes(result.evidence_b_id)
                  && result.review_decision !== "not_duplicate"
                );
                return (
                  <article className="evidence-cluster" key={`${analysis.id}-${index}`}>
                    <h4>Cluster {index + 1} · {members.length} evidence file(s)</h4>
                    <div className="evidence-cluster-members">{members.map(file => (
                      <div key={file.id}>
                        <strong>Evidence #{file.id} · {file.original_name}</strong>
                        <small>{file.format || "Opaque, exact-only"} · {(file.file_size / 1024).toFixed(1)} KB · SHA-256 {file.sha256.slice(0, 16)}…</small>
                      </div>
                    ))}</div>
                    <div className="evidence-cluster-pairs">{clusterResults.map(result => (
                      <div key={result.id}>
                        <span className={`badge ${result.classification}`}>{result.classification.replaceAll("_", " ")}</span>
                        <span>{result.similarity_percent ?? "—"}% similarity · {result.hamming_distance ?? "—"} Hamming distance</span>
                        <Link className="button ghost compact" to={`/comparison/${result.evidence_a_id}/${result.evidence_b_id}`}>Open comparison</Link>
                      </div>
                    ))}</div>
                  </article>
                );
              })}
            </div> : <div className="empty">No pairwise clusters remain in this session.</div>}
          </section>
        </>}

        <OriginalCopyAnalysis files={files} analysis={analysis} results={analysis?.results || []} />

        <section className="panel analysis-history-panel" id="analysis-history">
          <div className="analysis-section-heading">
            <div><h3>Previous analysis sessions</h3><p>Only the latest session is shown by default.</p></div>
            <button className="button ghost compact" onClick={() => setShowHistory(value => !value)}>
              {showHistory ? "Hide Previous Sessions" : `View Previous Sessions (${previousSessions.length})`}<ChevronDown size={14} className={showHistory ? "chevron-open" : ""} />
            </button>
          </div>
          {showHistory && <>
            {isAdmin && <div className="analysis-history-actions">
              <div className="selection-actions">
                <button className="button ghost compact" disabled={!previousSessions.length || allPreviousSelected} onClick={() => setSelectedAnalysisIds(new Set(previousSessions.map(session => session.id)))}>Select All</button>
                <button className="button ghost compact" disabled={!selectedAnalysisIds.size || deleting} onClick={() => setSelectedAnalysisIds(new Set())}>Deselect All</button>
                <span className="selection-count">{selectedAnalysisIds.size} selected</span>
              </div>
              <div className="analysis-delete-actions">
                <button className="button danger-outline compact" disabled={!selectedAnalysisIds.size || deleting} onClick={() => setDialogAction({ type: "selected" })}><Trash2 size={14} />Delete Selected</button>
                <button className="button danger-outline compact" disabled={!previousSessions.length || deleting} onClick={() => setDialogAction({ type: "previous" })}><Trash2 size={14} />Delete All Previous Results</button>
                <button className="button danger-outline compact" disabled={!sessions.length || deleting} onClick={() => setDialogAction({ type: "all" })}><Trash2 size={14} />Clear Previous Analysis</button>
              </div>
            </div>}
            {previousSessions.length ? <div className="analysis-session-list">
              {previousSessions.map(session => (
                <div className={`analysis-session-row${isAdmin ? "" : " analysis-session-row-readonly"}`} key={session.id}>
                  {isAdmin && <input
                    className="history-checkbox"
                    type="checkbox"
                    aria-label={`Select analysis session ${session.id}`}
                    checked={selectedAnalysisIds.has(session.id)}
                    onChange={() => toggleAnalysis(session.id)}
                  />}
                  <div className="analysis-session-info">
                    <strong>Analysis #{session.id}</strong>
                    <small>{formatTimestamp(session.completed_at || session.created_at)} · {session.total_evidence_files ?? session.total_images} evidence file(s)</small>
                  </div>
                  <span className={`badge analysis-${session.status}`}>{session.status.replaceAll("_", " ")}</span>
                  <div className="analysis-session-metrics">
                    <span>{session.exact_duplicate_count} exact</span>
                    <span>{session.near_duplicate_count} near</span>
                    <span>{session.average_similarity_percent === null ? "—" : `${session.average_similarity_percent}%`} avg similarity</span>
                  </div>
                  {isAdmin && <button className="icon-button analysis-delete-one" aria-label={`Delete analysis session ${session.id}`} disabled={deleting} onClick={() => setDialogAction({ type: "single", analysisId: session.id })}><Trash2 size={16} /></button>}
                </div>
              ))}
            </div> : <div className="empty">No previous analysis sessions.</div>}
          </>}
        </section>
      </>}

      {dialogAction && isAdmin && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !deleting) setDialogAction(null); }}>
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="analysis-dialog-title">
            <div className="dialog-icon"><Trash2 size={20} /></div>
            <h2 id="analysis-dialog-title">{dialogCopy.title}</h2>
            <p>{dialogCopy.body}</p>
            <div className="dialog-actions">
              <button className="button ghost" disabled={deleting} onClick={() => setDialogAction(null)}>Cancel</button>
              <button className="button primary" disabled={deleting} onClick={deleteConfirmed}>{deleting ? "Deleting..." : "Confirm Delete"}</button>
            </div>
          </section>
        </div>
      )}
      {resultDeleteDialog && isAdmin && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget && !resultDeleteBusy) setResultDeleteDialog(null);
        }}>
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="result-delete-title">
            <div className="dialog-icon"><Trash2 size={20} /></div>
            <h2 id="result-delete-title">Delete analysis findings?</h2>
            <p>
              This removes {resultDeleteDialog.type === "selected"
                ? `${selectedResultIds.size} selected finding(s)`
                : `${resultDeleteDialog.resultIds?.length ?? visibleResults.length} visible finding(s)`} from Analysis #{analysis?.id}.
              Original evidence, SHA-256 records, and retained lifetime pair history will remain untouched.
            </p>
            <div className="dialog-actions">
              <button className="button ghost" disabled={resultDeleteBusy} onClick={() => setResultDeleteDialog(null)}>Cancel</button>
              <button className="button primary" disabled={resultDeleteBusy} onClick={deleteSimilarityResults}>
                {resultDeleteBusy ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </section>
        </div>
      )}
    </AppLayout>
  );
}
