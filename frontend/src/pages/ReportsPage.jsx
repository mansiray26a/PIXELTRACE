import { useState } from "react";
import { BarChart3, FileText } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { API_URL, api } from "../services/api";

export default function ReportsPage() {
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/api/analysis/run", {});
      setAnalysis(data);
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Could not generate the analysis.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout>
      <PageTitle eyebrow="REPORTING / DOCUMENTATION" title="Reports"
        description="Generate and download PDF reports from persisted analysis sessions and their forensic evidence."
        action={<button className="button primary" onClick={generate} disabled={busy}><BarChart3 size={17} />{busy ? "Analyzing..." : "Generate Analysis"}</button>} />
      {error && <div className="status-message">{error}</div>}
      <section className="panel report-card"><FileText size={38} /><div>
        <h3>PIXELTRACE Analysis Report</h3>
        <p>PDF includes analysis settings, evidence details, hashes, pairwise results, timestamps, and limitations.</p>
        {analysis && <a className="button primary" href={`${API_URL}/api/reports/${analysis.id}`}>Download PDF · Analysis #{analysis.id}</a>}
      </div>
      {!analysis && <span className="muted">Generate an analysis to create a report.</span>}
      </section>
    </AppLayout>
  );
}
