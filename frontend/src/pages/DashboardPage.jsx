import { useEffect, useRef, useState } from "react";
import { Archive, ChevronRight, Fingerprint, MoreHorizontal, Trash2, X } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Link } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

export default function DashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [summary, setSummary] = useState(null);
  const [analysisSessions, setAnalysisSessions] = useState([]);
  const [selectedCurrentAnalysisId, setSelectedCurrentAnalysisId] = useState("");
  const [selectedAnalysisIds, setSelectedAnalysisIds] = useState(new Set());
  const [statistics, setStatistics] = useState(null);
  const [error, setError] = useState("");
  const [statisticsError, setStatisticsError] = useState("");
  const [statisticsLoading, setStatisticsLoading] = useState(true);
  const [analysisScope, setAnalysisScope] = useState("latest");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [running, setRunning] = useState(false);
  const [selectedActivity, setSelectedActivity] = useState(new Set());
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityNotice, setActivityNotice] = useState(null);
  const [activityDialog, setActivityDialog] = useState(null);
  const [analysisNotice, setAnalysisNotice] = useState(null);
  const [analysisMenuOpen, setAnalysisMenuOpen] = useState(false);
  const [manageAnalysisOpen, setManageAnalysisOpen] = useState(false);
  const [managementLoading, setManagementLoading] = useState(false);
  const [analysisDeleteDialog, setAnalysisDeleteDialog] = useState(null);
  const [analysisDeleteBusy, setAnalysisDeleteBusy] = useState(false);
  const [analysisSessionsLoaded, setAnalysisSessionsLoaded] = useState(false);
  const [analysisSessionsError, setAnalysisSessionsError] = useState(false);
  const statisticsRequestId = useRef(0);

  const refresh = async () => {
    try {
      const { data } = await api.get("/api/dashboard");
      setSummary(data);
      setSelectedActivity(new Set());
      setError("");
      return true;
    } catch {
      setError("Could not load recent audit activity. Check the backend connection.");
      return false;
    }
  };

  const refreshStatistics = async (filters = {
    analysisScope,
    startDate,
    endDate,
    analysisId: selectedCurrentAnalysisId,
  }) => {
    const requestId = ++statisticsRequestId.current;
    setStatisticsLoading(true);
    setStatisticsError("");
    const params = { analysis_scope: filters.analysisScope };
    if (filters.startDate) params.start_date = filters.startDate;
    if (filters.endDate) params.end_date = filters.endDate;
    if (filters.analysisId) params.analysis_id = filters.analysisId;
    try {
      const { data } = await api.get("/api/dashboard/statistics", { params });
      if (requestId === statisticsRequestId.current) setStatistics(data);
      return true;
    } catch (requestError) {
      if (requestId === statisticsRequestId.current) {
        setStatistics(null);
        setStatisticsError(requestError.response?.data?.detail || "Could not load dashboard statistics.");
      }
      return false;
    } finally {
      if (requestId === statisticsRequestId.current) setStatisticsLoading(false);
    }
  };

  const refreshAnalysisSessions = async () => {
    try {
      const { data } = await api.get("/api/analysis");
      setAnalysisSessions(data);
      setAnalysisSessionsError(false);
      setAnalysisNotice(current => current?.type === "error" ? null : current);
      const sessionIds = new Set(data.map(session => session.id));
      setSelectedCurrentAnalysisId(current => (
        sessionIds.has(Number(current))
          ? current
          : data[0] ? String(data[0].id) : ""
      ));
      setSelectedAnalysisIds(current => new Set([...current].filter(id => sessionIds.has(id))));
      return data;
    } catch (requestError) {
      setAnalysisSessionsError(true);
      setAnalysisNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not load analysis sessions.",
      });
      return null;
    } finally {
      setManagementLoading(false);
      setAnalysisSessionsLoaded(true);
    }
  };

  useEffect(() => {
    refresh();
    refreshAnalysisSessions();
  }, []);

  useEffect(() => {
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") {
        refresh();
        refreshStatistics();
        refreshAnalysisSessions();
      }
    };
    refreshStatistics();
    window.addEventListener("focus", refreshOnFocus);
    const interval = window.setInterval(() => {
      refreshStatistics();
      refreshAnalysisSessions();
    }, 30000);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      window.clearInterval(interval);
      statisticsRequestId.current += 1;
    };
  }, [analysisScope, startDate, endDate, selectedCurrentAnalysisId]);

  const runAnalysis = async () => {
    if (summary && summary.total_files === 0) {
      setError("Upload evidence before running an analysis.");
      return;
    }
    setRunning(true);
    setError("");
    try {
      const { data: completedAnalysis } = await api.post("/api/analysis/run", {});
      setSelectedCurrentAnalysisId(String(completedAnalysis.id));
      await Promise.all([
        refresh(),
        refreshStatistics({
          analysisScope,
          startDate,
          endDate,
          analysisId: completedAnalysis.id,
        }),
        refreshAnalysisSessions(),
      ]);
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Analysis failed.");
    } finally {
      setRunning(false);
    }
  };

  const activity = summary?.activity || [];
  const allActivitySelected = activity.length > 0
    && activity.every(item => selectedActivity.has(item.id));

  const toggleActivity = id => {
    setSelectedActivity(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const confirmActivityAction = async () => {
    if (!activityDialog) return;
    setActivityBusy(true);
    setActivityNotice(null);
    try {
      const response = activityDialog === "clear"
        ? await api.post("/api/dashboard/activity/archive-visible", {})
        : await api.post("/api/dashboard/activity/archive-selected", {
          audit_ids: Array.from(selectedActivity),
        });
      setActivityDialog(null);
      const refreshed = await refresh();
      setActivityNotice({
        type: refreshed ? "success" : "error",
        message: refreshed
          ? `${response.data.archived} activity item(s) removed from the dashboard feed. Original audit records remain preserved.`
          : "The activity action completed, but the dashboard could not refresh.",
      });
    } catch (requestError) {
      setActivityNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not update dashboard activity.",
      });
    } finally {
      setActivityBusy(false);
    }
  };

  const toggleAnalysisSelection = id => {
    setSelectedAnalysisIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openAnalysisManager = async () => {
    setAnalysisNotice(null);
    setManagementLoading(true);
    const loaded = await refreshAnalysisSessions();
    if (loaded) setManageAnalysisOpen(true);
  };

  const confirmAnalysisDeletion = async () => {
    if (!analysisDeleteDialog) return;
    setAnalysisDeleteBusy(true);
    setAnalysisNotice(null);
    try {
      const response = analysisDeleteDialog.type === "all"
        ? await api.delete("/api/analysis", { data: { confirm_deletion: true } })
        : analysisDeleteDialog.type === "selected"
          ? await api.delete("/api/analysis/selected", {
            data: { analysis_ids: Array.from(selectedAnalysisIds), confirm_deletion: true },
          })
          : await api.delete(`/api/analysis/${analysisDeleteDialog.analysisId}`, {
            data: { confirm_deletion: true },
          });
      setAnalysisDeleteDialog(null);
      setSelectedAnalysisIds(new Set());
      const [activityRefreshed, refreshedSessions] = await Promise.all([
        refresh(),
        refreshAnalysisSessions(),
      ]);
      const nextAnalysisId = refreshedSessions?.[0]?.id || "";
      setSelectedCurrentAnalysisId(String(nextAnalysisId));
      const statisticsRefreshed = await refreshStatistics({
        analysisScope,
        startDate,
        endDate,
        analysisId: nextAnalysisId,
      });
      const sessionsRefreshed = Boolean(refreshedSessions);
      const refreshed = activityRefreshed && statisticsRefreshed && sessionsRefreshed;
      setAnalysisNotice({
        type: refreshed ? "success" : "error",
        message: refreshed
          ? `${response.data.deleted_sessions} analysis session(s) and ${response.data.deleted_results} result(s) deleted. Evidence files, SHA-256 records, and audit logs were preserved.`
          : "Deletion completed, but some dashboard data could not be refreshed.",
      });
    } catch (requestError) {
      setAnalysisDeleteDialog(null);
      setAnalysisNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not delete the analysis session(s).",
      });
    } finally {
      setAnalysisDeleteBusy(false);
    }
  };

  const currentStatistics = statistics?.current_workspace;
  const currentAnalysis = statistics?.current_analysis;
  const overallStatistics = statistics?.overall;
  const chart = analysisSessions.slice(0, 8).reverse().map(session => ({
    name: `#${session.id}`,
    exact: session.exact_duplicate_count,
    near: session.near_duplicate_count,
  }));
  const resetDashboardView = () => {
    const alreadyReset = analysisScope === "latest" && !startDate && !endDate;
    setAnalysisScope("latest");
    setStartDate("");
    setEndDate("");
    if (alreadyReset) refreshStatistics({
      analysisScope: "latest",
      startDate: "",
      endDate: "",
      analysisId: selectedCurrentAnalysisId,
    });
  };

  return (
    <AppLayout>
      <PageTitle eyebrow="WORKSPACE / OVERVIEW" title="Investigation Overview"
        description="A live view of active evidence, current findings, investigator workload, and retained activity."
        action={<button className="button primary" onClick={runAnalysis} disabled={running}><Fingerprint size={17} />{running ? "Analyzing..." : "Run Analysis"}</button>} />
      {error && <div className="status-message">{error}</div>}
      {analysisNotice && <div className={`history-notice ${analysisNotice.type}`} role={analysisNotice.type === "error" ? "alert" : "status"}>
        <span>{analysisNotice.message}</span>
        <button className="icon-button" aria-label="Dismiss analysis notification" onClick={() => setAnalysisNotice(null)}><X size={15} /></button>
      </div>}
      <section className="statistics-section">
        <header className="statistics-section-header">
          <div><h2>Current Workspace Statistics</h2><p>Only evidence records with available payloads in the active upload workspace are counted.</p></div>
          <small>{statistics?.updated_at ? `Last updated ${formatTimestamp(statistics.updated_at)}` : "Loading timestamp…"}</small>
        </header>
        <div className="stat-grid">
          {[
            ["Currently Uploaded Files", currentStatistics?.current_uploaded_files, "Active evidence payloads verified in the workspace"],
            ["Currently Unique Contents", currentStatistics?.current_unique_evidence_contents ?? currentStatistics?.current_unique_image_contents, "Distinct SHA-256 hashes for active evidence"],
            ["Current Exact Duplicate Pairs", currentStatistics?.current_exact_duplicate_pairs, "Distinct exact pairs in the selected analysis scope"],
            ["Current Potential Near Pairs", currentStatistics?.current_potential_near_duplicate_pairs, "Distinct near pairs in the selected analysis scope"],
          ].map(([label, value, description]) => (
            <div className="stat" key={label}><span>{label}</span><strong>{statisticsLoading ? "…" : value ?? "—"}</strong><small>{description}</small></div>
          ))}
        </div>
        {statistics && currentStatistics?.current_uploaded_files === 0 && !statisticsLoading && <div className="empty statistics-empty">No active evidence is currently available. Historical upload and analysis records remain preserved.</div>}
      </section>
      <section className="investigation-queue-strip" aria-label="Investigation workload">
        <div><span>Pending reviews</span><strong>{statisticsLoading ? "…" : currentStatistics?.pending_investigator_reviews ?? 0}</strong></div>
        <div><span>Evidence clusters</span><strong>{statisticsLoading ? "…" : currentStatistics?.current_evidence_clusters ?? 0}</strong></div>
        <div><span>Confirmed groups</span><strong>{statisticsLoading ? "…" : currentStatistics?.confirmed_duplicate_groups ?? 0}</strong></div>
        <Link to="/analysis#review-queue">Open investigation queue <ChevronRight size={14} /></Link>
      </section>
      <section className="statistics-section current-analysis-statistics">
        <header className="statistics-section-header">
          <div><h2>Current Analysis Statistics</h2><p>Values below describe the selected session (latest by default), not all uploaded files.</p></div>
          <div className="current-analysis-controls">
            <label className="current-analysis-session-selector">
              <span>Analysis session</span>
              <select
                value={selectedCurrentAnalysisId}
                disabled={!analysisSessions.length || statisticsLoading}
                onChange={event => setSelectedCurrentAnalysisId(event.target.value)}
              >
                {analysisSessions.length ? analysisSessions.map((session, index) => (
                  <option key={session.id} value={session.id}>
                    Analysis #{session.id}{index === 0 ? " · Latest" : ""}
                  </option>
                )) : <option value="">No analysis sessions</option>}
              </select>
            </label>
            <span className={`badge analysis-${currentAnalysis?.status || (statisticsError ? "unavailable" : "not_started")}`}>
              {statisticsLoading && !currentAnalysis
                ? "Loading..."
                : statisticsError
                  ? "Unavailable"
                  : currentAnalysis?.status === "not_started"
                    ? "Analysis Not Started"
                    : (currentAnalysis?.status || "Analysis Not Started").replaceAll("_", " ")}
            </span>
          </div>
        </header>
        <div className="stat-grid">
          {[
            [currentAnalysis?.analysis_id === analysisSessions[0]?.id
              ? "Evidence Files in Latest Analysis"
              : "Evidence Files in Selected Analysis", currentAnalysis?.evidence_files_included ?? currentAnalysis?.images_included],
            ["Exact Duplicate Pairs", currentAnalysis?.exact_duplicate_pairs],
            ["Potential Near-Duplicate Pairs", currentAnalysis?.potential_near_duplicate_pairs],
            ["Unique Evidence Contents Analysed", currentAnalysis?.unique_evidence_contents_analysed ?? currentAnalysis?.unique_images_analysed],
          ].map(([label, value]) => (
            <div className="stat" key={label}><span>{label}</span><strong>{statisticsLoading ? "…" : value ?? "—"}</strong>
              {label === "Unique Evidence Contents Analysed" && currentAnalysis && !currentAnalysis.unique_images_complete && <small>Some legacy analysis evidence identifiers are unavailable.</small>}
            </div>
          ))}
        </div>
        <div className="current-analysis-meta">
          <span><strong>Analysis Date and Time</strong>{currentAnalysis?.analysis_datetime ? formatTimestamp(currentAnalysis.analysis_datetime) : "—"}</span>
          <span><strong>Analysis Status</strong>{currentAnalysis?.status === "not_started" ? "Analysis Not Started" : currentAnalysis?.status || "—"}</span>
        </div>
      </section>
      <section className="panel dashboard-filters">
        <label><span>Pair analysis scope</span><select value={analysisScope} onChange={event => setAnalysisScope(event.target.value)}>
          <option value="latest">Latest Analysis</option><option value="all">All Analyses</option>
        </select></label>
        <label><span>Analysis from date</span><input type="date" value={startDate} max={endDate || undefined} onChange={event => setStartDate(event.target.value)} /></label>
        <label><span>Analysis to date</span><input type="date" value={endDate} min={startDate || undefined} onChange={event => setEndDate(event.target.value)} /></label>
        <div className="dashboard-filter-actions">
          <button className="button ghost compact" onClick={() => refreshStatistics()} disabled={statisticsLoading}>{statisticsLoading ? "Refreshing..." : "Refresh Statistics"}</button>
          <button className="button ghost compact" onClick={resetDashboardView}>Reset Dashboard View</button>
          {isAdmin && <button className="button ghost compact" onClick={openAnalysisManager}><Fingerprint size={14} />Manage Analysis</button>}
        </div>
      </section>
      {statisticsError && <div className="status-message" role="alert">{statisticsError}</div>}
      {statistics && !statisticsLoading && <div className="notice dashboard-scope-notice">
        <span>{analysisScope === "latest"
          ? `Current pair scope: latest analysis${currentStatistics?.latest_analysis_id ? ` · Analysis #${currentStatistics.latest_analysis_id}` : " · no analysis in this date range"}`
          : `Current pair scope: all analyses · ${currentStatistics?.analysis_runs_count || 0} session(s); repeated evidence pairs are counted once`}
          {(startDate || endDate) && " · date range applies to analysis pairs only; file totals remain workspace-wide"}
        </span>
        {isAdmin && analysisScope === "latest" && currentStatistics?.latest_analysis_id && <div className="dashboard-analysis-menu-wrap">
          <button className="icon-button dashboard-analysis-menu-trigger" aria-label="Latest analysis actions" aria-expanded={analysisMenuOpen} onClick={() => setAnalysisMenuOpen(value => !value)}><MoreHorizontal size={19} /></button>
          {analysisMenuOpen && <div className="dashboard-analysis-menu">
            <button onClick={() => { setAnalysisDeleteDialog({ type: "single", analysisId: currentStatistics.latest_analysis_id }); setAnalysisMenuOpen(false); }}>Delete This Analysis</button>
          </div>}
        </div>}
      </div>}
      <section className="statistics-section lifetime-statistics">
        <header className="statistics-section-header">
          <div><h2>Overall / Lifetime Statistics</h2><p>Historical totals are retained independently from the active workspace and analysis-session list.</p></div>
        </header>
        <div className="stat-grid">
          {[
            ["Total Files Ever Uploaded", overallStatistics?.total_files_ever_uploaded, "Retained evidence lifecycle and upload audit records"],
            ["Total Analyses Performed", overallStatistics?.total_analyses_performed, "Completed analysis runs, including deleted sessions"],
            ["Total Files Permanently Deleted", overallStatistics?.total_files_permanently_deleted, "Payloads deleted by explicit confirmation; evidence records retained"],
            ["Total Unique Evidence Records Processed", overallStatistics?.total_unique_evidence_records_processed, "Distinct evidence IDs recorded in retained analysis history"],
          ].map(([label, value, description]) => (
            <div className="stat" key={label}><span>{label}</span><strong>{statisticsLoading ? "…" : value ?? "—"}</strong><small>{description}</small></div>
          ))}
        </div>
        {overallStatistics && (!overallStatistics.pair_history_complete || !overallStatistics.evidence_history_complete) && (
          <div className="notice statistics-history-warning" role="status">
            Some analysis sessions predate retained pair/evidence snapshots. Their run totals remain available from audit records, but pair identities or exact processed evidence IDs cannot be reconstructed; lifetime pair and processed-evidence counts include retained details only.
          </div>
        )}
      </section>
      {!statistics && statisticsLoading && <section className="stat-grid">
        {["Current Workspace Statistics", "Overall / Lifetime Statistics"].map(label => (
          <div className="stat" key={label}><span>{label}</span><strong>…</strong><small>Loading database statistics</small></div>
        ))}
      </section>}
      {analysisSessionsLoaded && !analysisSessionsError && analysisSessions.length === 0 && <section className="panel dashboard-empty-analysis">
        <Fingerprint size={32} />
        <h3>No analysis sessions</h3>
        <p>Analysis history is empty. Uploaded evidence remains preserved and can be analyzed at any time.</p>
        <button className="button primary" onClick={runAnalysis} disabled={running}>
          <Fingerprint size={16} />{running ? "Analyzing..." : "Run New Analysis"}
        </button>
      </section>}
      <section className="dashboard-grid">
        <article className="panel trend-panel">
          <header className="dashboard-panel-header"><div><h3>Analysis trends</h3><p>Exact and potential near-duplicate findings across recent completed sessions.</p></div><Link to="/analysis#analysis-history">View history <ChevronRight size={14} /></Link></header>
          {!analysisSessionsLoaded && !analysisSessionsError ? <div className="empty">Loading analysis sessions…</div>
            : chart.length ? <div className="chart">
              <ResponsiveContainer width="100%" height="100%"><BarChart data={chart}>
                <CartesianGrid strokeDasharray="2 4" stroke="var(--border)" /><XAxis dataKey="name" stroke="var(--text-muted)" />
                <YAxis allowDecimals={false} stroke="var(--text-muted)" /><Tooltip contentStyle={{ background: "var(--surface-card)", border: "1px solid var(--border)", color: "var(--text-primary)" }} />
                <Bar dataKey="exact" name="Exact pairs" fill="var(--accent-crimson)" radius={[2, 2, 0, 0]} />
                <Bar dataKey="near" name="Potential near pairs" fill="var(--accent-burgundy)" radius={[2, 2, 0, 0]} />
              </BarChart></ResponsiveContainer>
            </div> : analysisSessionsError ? <div className="empty">Analysis trend data is unavailable. Use Refresh Statistics to retry.</div>
              : <div className="empty">No completed analysis sessions yet. Run an analysis to create a trend.</div>}
        </article>
        <article className="panel latest-evidence-panel">
          <header className="dashboard-panel-header"><div><h3>Latest evidence</h3><p>Most recently registered active records.</p></div><Link to="/library">All evidence <ChevronRight size={14} /></Link></header>
          {summary?.recent_evidence?.length ? <div className="latest-evidence-list">
            {summary.recent_evidence.map(file => (
              <Link className="latest-evidence-row" key={file.id} to="/library">
                <span className="latest-evidence-icon"><Archive size={15} /></span>
                <span><strong>{file.original_name}</strong><small>Evidence #{file.id} · {file.format || "Exact-only"} · {(file.file_size / 1024).toFixed(1)} KB</small></span>
                <small>{formatTimestamp(file.created_at)}</small>
              </Link>
            ))}
          </div> : <div className="empty">{error || "No active evidence has been uploaded yet."}</div>}
        </article>
        {summary ? <article className="panel activity-panel">
          <header className="activity-panel-header">
            <div><h3>Recent audit activity</h3><small>{activity.length} visible item(s)</small></div>
            <div className="activity-panel-actions">
              {isAdmin && <button className="button danger-outline compact" disabled={!activity.length || activityBusy} onClick={() => setActivityDialog("clear")}>
                <Trash2 size={14} />Clear Visible Activity
              </button>}
              {isAdmin && <Link className="button ghost compact" to="/audit">Audit history</Link>}
            </div>
          </header>
          {activityNotice && <div className={`history-notice ${activityNotice.type}`} role={activityNotice.type === "error" ? "alert" : "status"}>
            <span>{activityNotice.message}</span>
            <button className="icon-button" aria-label="Dismiss activity notification" onClick={() => setActivityNotice(null)}><X size={15} /></button>
          </div>}
          {isAdmin && <div className="activity-selection-bar">
            <div className="selection-actions">
              <button className="button ghost compact" disabled={!activity.length || allActivitySelected} onClick={() => setSelectedActivity(new Set(activity.map(item => item.id)))}>Select All</button>
              <button className="button ghost compact" disabled={!selectedActivity.size || activityBusy} onClick={() => setSelectedActivity(new Set())}>Deselect All</button>
              <span>{selectedActivity.size} selected</span>
            </div>
            <button className="button danger-outline compact" disabled={!selectedActivity.size || activityBusy} onClick={() => setActivityDialog("selected")}>
              <Trash2 size={14} />Delete Selected
            </button>
          </div>}
          {activity.length ? activity.map(item => (
            <div className="activity" key={item.id}>
              {isAdmin && <input
                className="activity-checkbox"
                type="checkbox"
                aria-label={`Select activity ${item.action.replaceAll("_", " ")}`}
                checked={selectedActivity.has(item.id)}
                onChange={() => toggleActivity(item.id)}
              />}
              <span className="status-dot" />
              <div className="activity-copy">
                <strong>{item.action.replaceAll("_", " ")}</strong>
                <small>{item.details} · {formatTimestamp(item.created_at)}</small>
              </div>
            </div>
          )) : <div className="empty">No activity in the dashboard feed. Original audit records remain preserved.</div>}
        </article> : <article className="panel"><h3>Recent Audit Activity</h3><div className="empty">{error || "Loading recent activity..."}</div></article>}
      </section>
      {activityDialog && isAdmin && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !activityBusy) setActivityDialog(null); }}>
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="activity-dialog-title">
            <div className="dialog-icon"><Trash2 size={20} /></div>
            <h2 id="activity-dialog-title">{activityDialog === "clear" ? "Clear visible activity?" : `Delete ${selectedActivity.size} selected item(s)?`}</h2>
            <p>This only archives entries from the dashboard feed. Protected audit records remain in the database and are not permanently deleted.</p>
            <div className="dialog-actions">
              <button className="button ghost" disabled={activityBusy} onClick={() => setActivityDialog(null)}>Cancel</button>
              <button className="button primary" disabled={activityBusy} onClick={confirmActivityAction}>{activityBusy ? "Updating..." : "Confirm"}</button>
            </div>
          </section>
        </div>
      )}
      {manageAnalysisOpen && isAdmin && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !analysisDeleteBusy) setManageAnalysisOpen(false); }}>
          <section className="confirmation-dialog analysis-management-dialog" role="dialog" aria-modal="true" aria-labelledby="manage-analysis-title">
            <header className="analysis-management-header">
              <div><h2 id="manage-analysis-title">Manage Analysis</h2><p>Delete analysis sessions and derived pair results only. Evidence and SHA-256 records are never deleted.</p></div>
              <button className="icon-button" aria-label="Close analysis management" onClick={() => setManageAnalysisOpen(false)}><X size={18} /></button>
            </header>
            {analysisNotice && <div className={`history-notice ${analysisNotice.type}`} role={analysisNotice.type === "error" ? "alert" : "status"}>
              <span>{analysisNotice.message}</span>
              <button className="icon-button" aria-label="Dismiss analysis notification" onClick={() => setAnalysisNotice(null)}><X size={15} /></button>
            </div>}
            {managementLoading ? <div className="empty">Loading analysis sessions…</div> : analysisSessions.length ? <>
              <div className="analysis-management-toolbar">
                <div className="selection-actions">
                  <button className="button ghost compact" disabled={analysisSessions.every(session => selectedAnalysisIds.has(session.id))} onClick={() => setSelectedAnalysisIds(new Set(analysisSessions.map(session => session.id)))}>Select All</button>
                  <button className="button ghost compact" disabled={!selectedAnalysisIds.size || analysisDeleteBusy} onClick={() => setSelectedAnalysisIds(new Set())}>Deselect All</button>
                  <span className="selection-count">{selectedAnalysisIds.size} selected</span>
                </div>
                <div className="analysis-delete-actions">
                  <button className="button danger-outline compact" disabled={!selectedAnalysisIds.size || analysisDeleteBusy} onClick={() => setAnalysisDeleteDialog({ type: "selected" })}><Trash2 size={14} />Delete Selected</button>
                  <button className="button danger-outline compact" disabled={analysisDeleteBusy} onClick={() => setAnalysisDeleteDialog({ type: "all" })}><Trash2 size={14} />Delete All Analyses</button>
                </div>
              </div>
              <div className="analysis-management-list">
                {analysisSessions.map(session => (
                  <label className="analysis-management-row" key={session.id}>
                    <input
                      className="history-checkbox"
                      type="checkbox"
                      checked={selectedAnalysisIds.has(session.id)}
                      onChange={() => toggleAnalysisSelection(session.id)}
                      aria-label={`Select analysis ${session.id}`}
                    />
                    <span className="analysis-management-info">
                      <strong>Analysis #{session.id}{analysisSessions[0]?.id === session.id ? " · Latest" : ""}</strong>
                      <small>{formatTimestamp(session.completed_at || session.created_at)} · {session.total_evidence_files ?? session.total_images} evidence file(s)</small>
                      <small>{session.exact_duplicate_count} exact pair(s) · {session.near_duplicate_count} near pair(s) · {session.average_similarity_percent === null ? "—" : `${session.average_similarity_percent}%`} avg similarity</small>
                    </span>
                    <span className={`badge analysis-${session.status}`}>{session.status.replaceAll("_", " ")}</span>
                  </label>
                ))}
              </div>
            </> : <div className="empty">No analysis sessions remain. Original evidence and audit logs are preserved.</div>}
          </section>
        </div>
      )}
      {analysisDeleteDialog && isAdmin && (
        <div className="dialog-backdrop analysis-delete-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !analysisDeleteBusy) setAnalysisDeleteDialog(null); }}>
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="dashboard-analysis-delete-title">
            <div className="dialog-icon"><Trash2 size={20} /></div>
            <h2 id="dashboard-analysis-delete-title">
              {analysisDeleteDialog.type === "single"
                ? `Delete Analysis #${analysisDeleteDialog.analysisId}?`
                : analysisDeleteDialog.type === "all" ? "Delete all analyses?" : "Delete selected analyses?"}
            </h2>
            <p>This deletes analysis session records and their similarity results only. Original uploaded evidence, SHA-256 records, and audit logs will be preserved. The deletion is recorded in the audit log.</p>
            <div className="dialog-actions">
              <button className="button ghost" disabled={analysisDeleteBusy} onClick={() => setAnalysisDeleteDialog(null)}>Cancel</button>
              <button className="button primary" disabled={analysisDeleteBusy} onClick={confirmAnalysisDeletion}>{analysisDeleteBusy ? "Deleting..." : "Confirm Delete"}</button>
            </div>
          </section>
        </div>
      )}
    </AppLayout>
  );
}
