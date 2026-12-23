import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronRight, Fingerprint, RefreshCw } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Link } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";
import { notifyDataChanged, subscribeDataChanged } from "../utils/workspaceEvents";

const DISTRIBUTION_COLORS = {
  exact: "#c21e48",
  near: "#e05677",
  unique: "#6b4f5c",
  unmatched: "#3c2832",
};

export default function AnalyticsPage() {
  const [scope, setScope] = useState("current");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get("/api/dashboard/analytics");
      setData(response.data);
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Could not load analytics data. Check the backend connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
    const unsubscribe = subscribeDataChanged(() => {
      loadAnalytics();
    });
    const onFocus = () => {
      if (document.visibilityState === "visible") loadAnalytics();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [loadAnalytics]);

  const runAnalysisNow = async () => {
    setRunning(true);
    setError("");
    setNotice("");
    try {
      const { data: session } = await api.post("/api/analysis/run", {});
      await loadAnalytics();
      notifyDataChanged("analysis");
      setNotice(`Analysis #${session.id} completed across ${session.total_evidence_files ?? session.total_images} active evidence file(s).`);
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Could not run analysis on current evidence.");
    } finally {
      setRunning(false);
    }
  };

  const evidenceStats = data?.evidence_statistics;
  const overallStats = data?.overall_statistics;
  const freshness = data?.freshness;
  const distribution = data?.detection_distribution || [];
  const trends = data?.analysis_trends || [];
  const investigation = data?.investigation_metrics;
  const totalDistributionValue = distribution.reduce((sum, item) => sum + item.value, 0);
  const latestBatch = freshness?.latest_upload_batch || [];

  const overallDistribution = [
    { key: "exact", name: "Lifetime Exact Pairs", value: overallStats?.lifetime_exact_duplicate_pairs ?? 0 },
    { key: "near", name: "Lifetime Near Pairs", value: overallStats?.lifetime_near_duplicate_pairs ?? 0 },
    { key: "unique", name: "Unique Records Processed", value: overallStats?.total_unique_evidence_records_processed ?? 0 },
  ];
  const totalOverallDist = overallDistribution.reduce((sum, item) => sum + item.value, 0);

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / ANALYTICS"
        title="Analytics"
        description="Switch cleanly between statistics for your currently uploaded images and retained overall lifetime totals."
        action={
          <div className="page-title-actions-group">
            <button className="button ghost compact" type="button" onClick={loadAnalytics} disabled={loading || running}>
              <RefreshCw size={14} />{loading ? "Refreshing…" : "Refresh"}
            </button>
            <button className="button primary compact" type="button" onClick={runAnalysisNow} disabled={running || !(freshness?.active_files_count ?? 1)}>
              <Fingerprint size={14} />{running ? "Analyzing…" : "Run Analysis Now"}
            </button>
          </div>
        }
      />

      {error && <div className="status-message" role="alert">{error}</div>}
      {notice && <div className="history-notice success" role="status">{notice}</div>}

      {/* Two-option scope switcher: Current Uploaded Images vs Overall Statistics */}
      <div className="analytics-scope-tabs" role="tablist" aria-label="Analytics scope">
        <button
          type="button"
          role="tab"
          aria-selected={scope === "current"}
          className={`analytics-scope-tab${scope === "current" ? " active" : ""}`}
          onClick={() => setScope("current")}
        >
          Current Uploaded Images
          {freshness && <span className="tab-count">{freshness.active_files_count}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={scope === "overall"}
          className={`analytics-scope-tab${scope === "overall" ? " active" : ""}`}
          onClick={() => setScope("overall")}
        >
          Overall / Lifetime Statistics
          {overallStats && <span className="tab-count">{overallStats.total_files_ever_uploaded}</span>}
        </button>
      </div>

      {scope === "current" ? (
        <>
          {freshness?.analysis_out_of_sync && (
            <div className="freshness-alert" role="status">
              <AlertTriangle size={18} />
              <div>
                <strong>
                  {freshness.unanalyzed_files_count > 0
                    ? `${freshness.unanalyzed_files_count} newly uploaded file(s) have not been analyzed yet`
                    : "Current uploaded files do not match the latest analysis session"}
                </strong>
                <small>
                  Currently uploaded: {freshness.active_files_count} file(s)
                  {freshness.latest_analysis_id
                    ? ` · Latest analysis #${freshness.latest_analysis_id} covered ${freshness.latest_analysis_files_count} file(s) on ${formatTimestamp(freshness.latest_analysis_at)}.`
                    : " · No completed analysis exists yet."}
                  {" "}Click <strong>Run Analysis Now</strong> to update exact &amp; near-duplicate results for your current images.
                </small>
              </div>
              <button className="button primary compact" type="button" onClick={runAnalysisNow} disabled={running}>
                <Fingerprint size={14} />{running ? "Analyzing…" : "Run Analysis"}
              </button>
            </div>
          )}

          {latestBatch.length > 0 && (
            <section className="panel latest-batch-panel">
              <header className="dashboard-panel-header">
                <div>
                  <h3>Most Recently Uploaded Batch ({latestBatch.length} file{latestBatch.length === 1 ? "" : "s"})</h3>
                  <p>Uploaded together around {formatTimestamp(latestBatch[0].created_at)}. Manage or delete files in Evidence.</p>
                </div>
                <Link className="inline-link" to="/library">Manage / Delete Evidence <ChevronRight size={14} /></Link>
              </header>
              <div className="latest-batch-chips">
                {latestBatch.map(file => (
                  <span className="batch-chip" key={file.id}>
                    <strong>#{file.id}</strong> {file.original_name}
                    <small>{file.format || "Exact-only"} · {(file.file_size / 1024).toFixed(1)} KB</small>
                  </span>
                ))}
              </div>
            </section>
          )}

          <section className="statistics-section" aria-labelledby="analytics-evidence-heading">
            <header className="statistics-section-header">
              <div>
                <h2 id="analytics-evidence-heading">Current Uploaded Evidence Statistics</h2>
                <p>Strictly counts currently active uploaded files and duplicate pairs between those active files in the latest analysis.</p>
              </div>
              <small>{data?.updated_at ? `Updated ${formatTimestamp(data.updated_at)}` : "Loading…"}</small>
            </header>
            <div className="stat-grid">
              <div className="stat">
                <span>Active Uploaded Files</span>
                <strong>{loading && !data ? "…" : evidenceStats?.total_evidence ?? 0}</strong>
                <small>Currently stored in workspace</small>
              </div>
              <div className="stat">
                <span>Unique Contents</span>
                <strong>{loading && !data ? "…" : evidenceStats?.unique_evidence ?? 0}</strong>
                <small>Distinct SHA-256 hashes right now</small>
              </div>
              <div className="stat">
                <span>Exact Duplicate Pairs</span>
                <strong>{loading && !data ? "…" : evidenceStats?.exact_duplicate_findings ?? 0}</strong>
                <small>{freshness?.latest_analysis_id ? `From Analysis #${freshness.latest_analysis_id}` : "Run analysis to compute"}</small>
              </div>
              <div className="stat">
                <span>Potential Near Pairs</span>
                <strong>{loading && !data ? "…" : evidenceStats?.potential_near_duplicate_pairs ?? 0}</strong>
                <small>{freshness?.latest_analysis_id ? `From Analysis #${freshness.latest_analysis_id}` : "Run analysis to compute"}</small>
              </div>
            </div>
          </section>

          <section className="statistics-section" aria-labelledby="analytics-distribution-heading">
            <header className="statistics-section-header">
              <div>
                <h2 id="analytics-distribution-heading">Detection Distribution (Current Files)</h2>
                <p>Exact duplicates, potential near duplicates, unique contents, and unmatched active files.</p>
              </div>
              <Link className="inline-link" to="/analysis#comparison-workspace">
                Compare Original vs Copy <ChevronRight size={14} />
              </Link>
            </header>
            <div className="analytics-two-col">
              <div className="analytics-chart-card">
                {totalDistributionValue > 0 ? (
                  <div className="chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={distribution}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={62}
                          outerRadius={96}
                          paddingAngle={2}
                          stroke="var(--obsidian)"
                          strokeWidth={2}
                        >
                          {distribution.map(entry => (
                            <Cell key={entry.key} fill={DISTRIBUTION_COLORS[entry.key] || "#800f2f"} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            background: "var(--surface-card)",
                            border: "1px solid var(--border)",
                            color: "var(--text-primary)",
                            fontSize: "12px",
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="empty">No active evidence or detection data yet.</div>
                )}
              </div>
              <div className="analytics-chart-card distribution-list-card">
                {distribution.map(item => {
                  const pct = totalDistributionValue > 0
                    ? Math.round((item.value / totalDistributionValue) * 100)
                    : 0;
                  return (
                    <div className="distribution-row" key={item.key}>
                      <span className="distribution-dot" style={{ background: DISTRIBUTION_COLORS[item.key] }} />
                      <div className="distribution-meta">
                        <strong>{item.name}</strong>
                        <div className="distribution-bar-track">
                          <span style={{ width: `${pct}%`, background: DISTRIBUTION_COLORS[item.key] }} />
                        </div>
                      </div>
                      <div className="distribution-value">
                        <strong>{item.value}</strong>
                        <small>{pct}%</small>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="statistics-section" aria-labelledby="analytics-investigation-heading">
            <header className="statistics-section-header">
              <div>
                <h2 id="analytics-investigation-heading">Investigation Metrics (Latest Analysis)</h2>
                <p>Review progress and pairwise clusters for your active uploaded files.</p>
              </div>
              <Link className="inline-link" to="/analysis#review-queue">
                Open review queue <ChevronRight size={14} />
              </Link>
            </header>
            <div className="stat-grid analytics-investigation-grid">
              <div className="stat">
                <span>Pending Reviews</span>
                <strong>{loading && !data ? "…" : investigation?.pending_reviews ?? 0}</strong>
                <small>Findings awaiting review</small>
              </div>
              <div className="stat">
                <span>Confirmed Findings</span>
                <strong>{loading && !data ? "…" : investigation?.confirmed_findings ?? 0}</strong>
                <small>Verified duplicate matches</small>
              </div>
              <div className="stat">
                <span>Dismissed Findings</span>
                <strong>{loading && !data ? "…" : investigation?.dismissed_findings ?? 0}</strong>
                <small>Marked not duplicate</small>
              </div>
              <div className="stat">
                <span>Evidence Clusters</span>
                <strong>{loading && !data ? "…" : investigation?.evidence_clusters ?? 0}</strong>
                <small>Active groups · {investigation?.total_reports ?? 0} report(s)</small>
              </div>
            </div>
          </section>
        </>
      ) : (
        <>
          <section className="statistics-section" aria-labelledby="overall-stats-heading">
            <header className="statistics-section-header">
              <div>
                <h2 id="overall-stats-heading">Overall / Lifetime Statistics</h2>
                <p>Retained cumulative totals across all uploads, analyses, and explicit deletions since the workspace began.</p>
              </div>
              <small>{data?.updated_at ? `Updated ${formatTimestamp(data.updated_at)}` : "Loading…"}</small>
            </header>
            <div className="stat-grid">
              <div className="stat">
                <span>Total Files Ever Uploaded</span>
                <strong>{loading && !data ? "…" : overallStats?.total_files_ever_uploaded ?? 0}</strong>
                <small>Includes currently active and deleted files</small>
              </div>
              <div className="stat">
                <span>Total Analyses Performed</span>
                <strong>{loading && !data ? "…" : overallStats?.total_analyses_performed ?? 0}</strong>
                <small>All completed runs including deleted sessions</small>
              </div>
              <div className="stat">
                <span>Total Permanently Deleted</span>
                <strong>{loading && !data ? "…" : overallStats?.total_files_permanently_deleted ?? 0}</strong>
                <small>Payloads removed; hashes retained</small>
              </div>
              <div className="stat">
                <span>Unique Records Processed</span>
                <strong>{loading && !data ? "…" : overallStats?.total_unique_evidence_records_processed ?? 0}</strong>
                <small>Distinct evidence IDs ever analyzed</small>
              </div>
            </div>
          </section>

          <section className="statistics-section" aria-labelledby="overall-distribution-heading">
            <header className="statistics-section-header">
              <div>
                <h2 id="overall-distribution-heading">Lifetime Detection Summary</h2>
                <p>Deduplicated exact and near-duplicate pairs recorded across all retained analysis history.</p>
              </div>
            </header>
            <div className="analytics-two-col">
              <div className="analytics-chart-card">
                {totalOverallDist > 0 ? (
                  <div className="chart">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={overallDistribution}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={62}
                          outerRadius={96}
                          paddingAngle={2}
                          stroke="var(--obsidian)"
                          strokeWidth={2}
                        >
                          {overallDistribution.map(entry => (
                            <Cell key={entry.key} fill={DISTRIBUTION_COLORS[entry.key] || "#800f2f"} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            background: "var(--surface-card)",
                            border: "1px solid var(--border)",
                            color: "var(--text-primary)",
                            fontSize: "12px",
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="empty">No historical detection data yet.</div>
                )}
              </div>
              <div className="analytics-chart-card distribution-list-card">
                {overallDistribution.map(item => {
                  const pct = totalOverallDist > 0
                    ? Math.round((item.value / totalOverallDist) * 100)
                    : 0;
                  return (
                    <div className="distribution-row" key={item.key}>
                      <span className="distribution-dot" style={{ background: DISTRIBUTION_COLORS[item.key] }} />
                      <div className="distribution-meta">
                        <strong>{item.name}</strong>
                        <div className="distribution-bar-track">
                          <span style={{ width: `${pct}%`, background: DISTRIBUTION_COLORS[item.key] }} />
                        </div>
                      </div>
                      <div className="distribution-value">
                        <strong>{item.value}</strong>
                        <small>{pct}%</small>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="statistics-section" aria-labelledby="analytics-trends-heading">
            <header className="statistics-section-header">
              <div>
                <h2 id="analytics-trends-heading">Analysis Trends &amp; Processing History</h2>
                <p>Duplicate detection counts across completed analysis sessions over time.</p>
              </div>
              <Link className="inline-link" to="/analysis#analysis-history">
                Manage / Delete History <ChevronRight size={14} />
              </Link>
            </header>
            <div className="analytics-chart-card">
              {trends.length ? (
                <div className="chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trends} barCategoryGap="24%">
                      <CartesianGrid strokeDasharray="2 4" stroke="var(--border)" />
                      <XAxis dataKey="label" stroke="var(--text-muted)" fontSize={11} />
                      <YAxis allowDecimals={false} stroke="var(--text-muted)" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          background: "var(--surface-card)",
                          border: "1px solid var(--border)",
                          color: "var(--text-primary)",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="exact_duplicates" name="Exact Duplicates" fill="#c21e48" radius={[2, 2, 0, 0]} maxBarSize={44} />
                      <Bar dataKey="near_duplicates" name="Near Duplicates" fill="#800f2f" radius={[2, 2, 0, 0]} maxBarSize={44} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="empty">No completed analysis sessions recorded yet. Run an analysis to populate trends.</div>
              )}
            </div>
            {trends.length > 0 && (
              <div className="table-scroll analytics-history-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Session</th>
                      <th>Completed (IST)</th>
                      <th>Files Processed</th>
                      <th>Exact Pairs</th>
                      <th>Near Pairs</th>
                      <th>Algorithm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trends.slice().reverse().slice(0, 15).map(item => (
                      <tr key={item.analysis_id}>
                        <td><strong>Analysis #{item.analysis_id}</strong></td>
                        <td>{formatTimestamp(item.date)}</td>
                        <td>{item.total_files}</td>
                        <td>{item.exact_duplicates}</td>
                        <td>{item.near_duplicates}</td>
                        <td><small className="muted">{item.algorithm}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </AppLayout>
  );
}
