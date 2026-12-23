import { useEffect, useRef, useState } from "react";
import { Archive, BarChart3, ChevronRight, Fingerprint, Trash2, X } from "lucide-react";
import { Link } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import BulkActionToolbar from "../components/BulkActionToolbar";
import ConfirmDialog from "../components/ConfirmDialog";
import PageTitle from "../components/PageTitle";
import useRecordSelection from "../hooks/useRecordSelection";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";
import { notifyDataChanged, subscribeDataChanged } from "../utils/workspaceEvents";

export default function DashboardPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [summary, setSummary] = useState(null);
  const [statistics, setStatistics] = useState(null);
  const [error, setError] = useState("");
  const [statisticsError, setStatisticsError] = useState("");
  const [statisticsLoading, setStatisticsLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityNotice, setActivityNotice] = useState(null);
  const [activityDialog, setActivityDialog] = useState(null);
  const statisticsRequestId = useRef(0);
  const activitySelection = useRecordSelection();

  const refresh = async () => {
    try {
      const { data } = await api.get("/api/dashboard");
      setSummary(data);
      activitySelection.clear();
      setError("");
      return true;
    } catch {
      setError("Could not load recent audit activity. Check the backend connection.");
      return false;
    }
  };

  const refreshStatistics = async () => {
    const requestId = ++statisticsRequestId.current;
    setStatisticsLoading(true);
    setStatisticsError("");
    try {
      const { data } = await api.get("/api/dashboard/statistics", {
        params: { analysis_scope: "latest" },
      });
      if (requestId === statisticsRequestId.current) setStatistics(data);
      return true;
    } catch (requestError) {
      if (requestId === statisticsRequestId.current) {
        setStatistics(null);
        setStatisticsError(requestError.response?.data?.detail || "Could not load workspace overview.");
      }
      return false;
    } finally {
      if (requestId === statisticsRequestId.current) setStatisticsLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    refreshStatistics();
    const unsubscribe = subscribeDataChanged(() => {
      refresh();
      refreshStatistics();
    });
    const refreshOnFocus = () => {
      if (document.visibilityState === "visible") {
        refresh();
        refreshStatistics();
      }
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", refreshOnFocus);
      statisticsRequestId.current += 1;
    };
  }, []);

  const runAnalysis = async () => {
    if (summary && summary.total_files === 0) {
      setError("Upload evidence before running an analysis.");
      return;
    }
    setRunning(true);
    setError("");
    try {
      await api.post("/api/analysis/run", {});
      await Promise.all([refresh(), refreshStatistics()]);
      notifyDataChanged("analysis");
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Analysis failed.");
    } finally {
      setRunning(false);
    }
  };

  const activity = summary?.activity || [];
  const allActivitySelected = activity.length > 0 && activity.every(item => activitySelection.has(item.id));

  const confirmActivityAction = async () => {
    if (!activityDialog) return;
    setActivityBusy(true);
    setActivityNotice(null);
    try {
      const response = activityDialog === "clear"
        ? await api.post("/api/dashboard/activity/archive-visible", {})
        : await api.post("/api/dashboard/activity/archive-selected", {
          audit_ids: activitySelection.toArray(),
        });
      setActivityDialog(null);
      const refreshed = await refresh();
      setActivityNotice({
        type: refreshed ? "success" : "error",
        message: refreshed
          ? `${response.data.archived} activity item(s) archived from the dashboard feed. Protected audit records remain preserved.`
          : "The activity action completed, but the dashboard could not refresh.",
      });
    } catch (requestError) {
      setActivityDialog(null);
      setActivityNotice({
        type: "error",
        message: requestError.response?.data?.detail || "Could not update dashboard activity.",
      });
    } finally {
      setActivityBusy(false);
    }
  };

  const workspace = statistics?.current_workspace;
  const overall = statistics?.overall;

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / OVERVIEW"
        title="Investigation Overview"
        description="Operational summary of active evidence, investigator workload, recent uploads, and feed activity."
        action={
          <div className="page-title-actions-group">
            <Link className="button ghost" to="/analytics">
              <BarChart3 size={16} />View Analytics
            </Link>
            <button className="button primary" onClick={runAnalysis} disabled={running}>
              <Fingerprint size={17} />{running ? "Analyzing..." : "Run Analysis"}
            </button>
          </div>
        }
      />

      {error && <div className="status-message" role="alert">{error}</div>}
      {statisticsError && <div className="status-message" role="alert">{statisticsError}</div>}

      <section className="statistics-section">
        <header className="statistics-section-header">
          <div>
            <h2>Workspace Status</h2>
            <p>Live snapshot of active evidence and open investigation tasks. View full charts and trends in Analytics.</p>
          </div>
          <small>{statistics?.updated_at ? `Updated ${formatTimestamp(statistics.updated_at)}` : "Loading…"}</small>
        </header>
        <div className="stat-grid">
          <div className="stat">
            <span>Active Evidence Files</span>
            <strong>{statisticsLoading && !statistics ? "…" : workspace?.current_uploaded_files ?? 0}</strong>
            <small>Available payloads verified in workspace</small>
          </div>
          <div className="stat">
            <span>Unique Contents</span>
            <strong>{statisticsLoading && !statistics ? "…" : workspace?.current_unique_evidence_contents ?? 0}</strong>
            <small>Distinct SHA-256 hashes</small>
          </div>
          <div className="stat">
            <span>Pending Reviews</span>
            <strong>{statisticsLoading && !statistics ? "…" : workspace?.pending_investigator_reviews ?? 0}</strong>
            <small>Findings awaiting review</small>
          </div>
          <div className="stat">
            <span>Evidence Clusters</span>
            <strong>{statisticsLoading && !statistics ? "…" : workspace?.current_evidence_clusters ?? 0}</strong>
            <small>Pairwise matched groups</small>
          </div>
        </div>
      </section>

      <section className="investigation-queue-strip" aria-label="Quick navigation">
        <div className="queue-strip-item">
          <span>Latest Analysis</span>
          <strong>{workspace?.latest_analysis_id ? `#${workspace.latest_analysis_id}` : "None"}</strong>
        </div>
        <div className="queue-strip-item">
          <span>Confirmed Groups</span>
          <strong>{statisticsLoading && !statistics ? "…" : workspace?.confirmed_duplicate_groups ?? 0}</strong>
        </div>
        <div className="queue-strip-item">
          <span>Total Analyses Run</span>
          <strong>{statisticsLoading && !statistics ? "…" : overall?.total_analyses_performed ?? 0}</strong>
        </div>
        <div className="queue-strip-links">
          <Link className="inline-link" to="/analysis#review-queue">Review queue <ChevronRight size={14} /></Link>
          <Link className="inline-link" to="/analytics">Analytics <ChevronRight size={14} /></Link>
        </div>
      </section>

      <section className="dashboard-grid">
        <article className="panel latest-evidence-panel">
          <header className="dashboard-panel-header">
            <div>
              <h3>Latest Evidence</h3>
              <p>Most recently registered active records.</p>
            </div>
            <Link className="inline-link" to="/library">All evidence <ChevronRight size={14} /></Link>
          </header>
          {summary?.recent_evidence?.length ? (
            <div className="latest-evidence-list">
              {summary.recent_evidence.map(file => (
                <Link className="latest-evidence-row" key={file.id} to="/library">
                  <span className="latest-evidence-icon"><Archive size={15} /></span>
                  <span className="latest-evidence-copy">
                    <strong>{file.original_name}</strong>
                    <small>E-{String(file.id).padStart(6, "0")} · {file.format || "Exact-only"} · {(file.file_size / 1024).toFixed(1)} KB</small>
                  </span>
                  <small className="latest-evidence-time">{formatTimestamp(file.created_at)}</small>
                </Link>
              ))}
            </div>
          ) : (
            <div className="empty">{error || "No active evidence has been uploaded yet."}</div>
          )}
        </article>

        <article className="panel activity-panel">
          <header className="activity-panel-header">
            <div>
              <h3>Recent Audit Activity</h3>
              <small>{activity.length} visible item(s) in feed</small>
            </div>
            <div className="activity-panel-actions">
              {isAdmin && (
                <button
                  className="button danger-outline compact"
                  disabled={!activity.length || activityBusy}
                  onClick={() => setActivityDialog("clear")}
                >
                  <Trash2 size={14} />Clear Feed
                </button>
              )}
              {isAdmin && <Link className="button ghost compact" to="/audit">Audit History</Link>}
            </div>
          </header>

          {activityNotice && (
            <div className={`history-notice ${activityNotice.type}`} role={activityNotice.type === "error" ? "alert" : "status"}>
              <span>{activityNotice.message}</span>
              <button className="icon-button" aria-label="Dismiss activity notification" onClick={() => setActivityNotice(null)}><X size={15} /></button>
            </div>
          )}

          {isAdmin && activity.length > 0 && (
            <div className="activity-selection-bar">
              <button
                className="button ghost compact"
                disabled={allActivitySelected}
                onClick={() => activitySelection.selectAll(activity.map(item => item.id))}
              >
                Select All ({activity.length})
              </button>
            </div>
          )}

          {isAdmin && (
            <BulkActionToolbar
              selectedCount={activitySelection.selectedCount}
              recordLabel="feed item"
              onDeleteSelected={() => setActivityDialog("selected")}
              deleteLabel="Archive Selected"
              onClear={activitySelection.clear}
              busy={activityBusy}
            />
          )}

          {activity.length ? activity.map(item => (
            <div className={`activity${activitySelection.has(item.id) ? " row-selected" : ""}`} key={item.id}>
              {isAdmin && (
                <input
                  className="activity-checkbox"
                  type="checkbox"
                  aria-label={`Select activity ${item.action.replaceAll("_", " ")}`}
                  checked={activitySelection.has(item.id)}
                  onChange={() => activitySelection.toggle(item.id)}
                />
              )}
              <span className="status-dot" />
              <div className="activity-copy">
                <strong>{item.action.replaceAll("_", " ")}</strong>
                <small>{item.details} · {formatTimestamp(item.created_at)}</small>
              </div>
            </div>
          )) : <div className="empty">No activity in the dashboard feed. Protected audit records remain preserved.</div>}
        </article>
      </section>

      <ConfirmDialog
        open={Boolean(activityDialog && isAdmin)}
        title={activityDialog === "clear" ? "Archive visible feed activity?" : "Archive selected feed items?"}
        affectedCount={activityDialog === "clear" ? activity.length : activitySelection.selectedCount}
        affectedLabel="feed item"
        description="This only archives items from the dashboard feed. Protected source audit records remain preserved in the database and are never deleted."
        confirmLabel="Confirm Archive"
        busyLabel="Archiving…"
        busy={activityBusy}
        danger={false}
        onCancel={() => setActivityDialog(null)}
        onConfirm={confirmActivityAction}
      />
    </AppLayout>
  );
}
