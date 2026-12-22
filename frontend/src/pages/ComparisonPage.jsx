import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { API_URL, api } from "../services/api";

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
      <PageTitle eyebrow="FORENSIC REVIEW" title="Image Comparison" />
      {error && <div className="status-message">{error}</div>}
      {files.length === 2 ? <section className="compare">
        {files.map(file => <article className="panel compare-card" key={file.id}>
          <img src={`${API_URL}/api/files/${file.id}/image`} alt={file.original_name} />
          <h3>{file.original_name}</h3>
          <dl>
            <dt>Format</dt><dd>{file.format}</dd>
            <dt>Dimensions</dt><dd>{file.width} × {file.height}</dd>
            <dt>Size</dt><dd>{(file.file_size / 1024).toFixed(1)} KB</dd>
            <dt>SHA-256</dt><dd className="hash">{file.sha256}</dd>
            <dt>pHash</dt><dd className="hash">{file.phash}</dd>
          </dl>
        </article>)}
      </section> : !error && <div className="panel empty">Loading evidence details...</div>}
    </AppLayout>
  );
}
