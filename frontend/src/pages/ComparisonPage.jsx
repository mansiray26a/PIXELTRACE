import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import EvidenceDownloadButton from "../components/EvidenceDownloadButton";
import EvidenceImage from "../components/EvidenceImage";
import { api } from "../services/api";

export default function ComparisonPage() {
  const { a, b } = useParams();
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([api.get(`/api/files/${a}`), api.get(`/api/files/${b}`)])
      .then(([first, second]) => setFiles([first.data, second.data]))
      .catch(() => setError("Could not load both evidence records."));
  }, [a, b]);

  return (
    <AppLayout>
      <PageTitle
        eyebrow="ANALYSIS / COMPARISON"
        title="Comparison Workspace"
        description="Review two evidence records side by side. Similarity indicates a relationship for investigation, not authenticity or source attribution."
      />
      {error && <div className="status-message">{error}</div>}
      {files.length === 2 ? <section className="compare">
        {files.map(file => <article className="panel compare-card" key={file.id}>
          {file.format
            ? <EvidenceImage evidence={file} />
            : <div className="provenance-preview-unavailable">Opaque evidence file · exact-duplicate analysis only</div>}
          <h3>{file.original_name}</h3>
          <EvidenceDownloadButton evidence={file} />
          <dl>
            <dt>Format</dt><dd>{file.format || "Opaque file (exact-only)"}</dd>
            <dt>Dimensions</dt><dd>{file.width && file.height ? `${file.width} × ${file.height}` : "Not applicable"}</dd>
            <dt>Size</dt><dd>{(file.file_size / 1024).toFixed(1)} KB</dd>
            <dt>SHA-256</dt><dd className="hash">{file.sha256}</dd>
            <dt>pHash</dt><dd className="hash">{file.phash || "Not available for this file"}</dd>
          </dl>
        </article>)}
      </section> : !error && <div className="panel empty">Loading evidence details...</div>}
    </AppLayout>
  );
}
