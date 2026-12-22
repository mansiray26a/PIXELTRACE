import { Fragment, useEffect, useRef, useState } from "react";
import { API_URL, api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

const CLASSIFICATIONS = [
  { value: "verified_provenance", label: "Verified Provenance" },
  { value: "likely_derivative", label: "Likely Derivative" },
  { value: "undetermined", label: "Undetermined" },
];

const classificationLabel = value =>
  CLASSIFICATIONS.find(item => item.value === value)?.label || value;

export default function OriginalCopyAnalysis({ files }) {
  const [pair, setPair] = useState({ a: "", b: "" });
  const [comparison, setComparison] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [classification, setClassification] = useState("undetermined");
  const [investigator, setInvestigator] = useState("");
  const [sourceEvidenceId, setSourceEvidenceId] = useState("");
  const [trustedSourceReference, setTrustedSourceReference] = useState("");
  const [chainOfCustodyNotes, setChainOfCustodyNotes] = useState("");
  const [decisionNotes, setDecisionNotes] = useState("");
  const comparisonRequestId = useRef(0);

  useEffect(() => {
    setPair(current => {
      const currentIds = new Set(files.map(file => String(file.id)));
      const a = currentIds.has(current.a) ? current.a : String(files[0]?.id || "");
      const b = currentIds.has(current.b) && current.b !== a
        ? current.b
        : String(files.find(file => String(file.id) !== a)?.id || "");
      return { a, b };
    });
  }, [files]);

  const loadComparison = async (evidenceAId = pair.a, evidenceBId = pair.b) => {
    const requestId = ++comparisonRequestId.current;
    if (!evidenceAId || !evidenceBId || evidenceAId === evidenceBId) {
      setComparison(null);
      setError("");
      setLoading(false);
      return false;
    }
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get(`/api/provenance/compare/${evidenceAId}/${evidenceBId}`);
      if (requestId === comparisonRequestId.current) setComparison(data);
      return true;
    } catch (requestError) {
      if (requestId === comparisonRequestId.current) {
        setComparison(null);
        setError(requestError.response?.data?.detail || "Could not compare the selected evidence.");
      }
      return false;
    } finally {
      if (requestId === comparisonRequestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadComparison();
    return () => { comparisonRequestId.current += 1; };
  }, [pair.a, pair.b]);

  const submitAssessment = async event => {
    event.preventDefault();
    if (!pair.a || !pair.b || pair.a === pair.b) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api.post("/api/provenance/assessments", {
        evidence_a_id: Number(pair.a),
        evidence_b_id: Number(pair.b),
        classification,
        investigator,
        source_evidence_id: sourceEvidenceId ? Number(sourceEvidenceId) : null,
        trusted_source_reference: trustedSourceReference || null,
        chain_of_custody_notes: chainOfCustodyNotes || null,
        decision_notes: decisionNotes,
      });
      const refreshed = await loadComparison();
      setNotice(refreshed
        ? "Investigator assessment recorded and added to the audit log."
        : "Assessment was recorded, but comparison details could not be refreshed.");
      setDecisionNotes("");
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Could not record this assessment.");
    } finally {
      setSaving(false);
    }
  };

  const sourceRequired = classification === "verified_provenance" || Boolean(sourceEvidenceId);
  const findings = comparison?.findings;

  return (
    <section className="panel provenance-panel">
      <div className="analysis-section-heading">
        <div>
          <h3>Original vs. Copy Analysis</h3>
          <p>Compare available evidence and document an investigator conclusion. PIXELTRACE does not assign originality.</p>
        </div>
      </div>
      <div className="provenance-selectors">
        <label><span>Image A</span><select value={pair.a} disabled={saving} onChange={event => { setSourceEvidenceId(""); setNotice(""); setPair(current => ({ ...current, a: event.target.value })); }}>
          <option value="">Select evidence</option>
          {files.map(file => <option key={file.id} value={file.id} disabled={String(file.id) === pair.b}>{file.original_name} · #{file.id}</option>)}
        </select></label>
        <label><span>Image B</span><select value={pair.b} disabled={saving} onChange={event => { setSourceEvidenceId(""); setNotice(""); setPair(current => ({ ...current, b: event.target.value })); }}>
          <option value="">Select evidence</option>
          {files.map(file => <option key={file.id} value={file.id} disabled={String(file.id) === pair.a}>{file.original_name} · #{file.id}</option>)}
        </select></label>
      </div>
      {error && <div className="status-message" role="alert">{error}</div>}
      {notice && <div className="history-notice success" role="status">{notice}</div>}
      {files.length < 2 ? <div className="empty">Upload at least two images to compare provenance indicators.</div>
        : loading ? <div className="empty">Loading comparison evidence…</div>
          : comparison && <>
            <div className="provenance-findings">
              <span>SHA-256: <strong>{findings.sha256_identical ? "identical bytes" : "different bytes"}</strong></span>
              <span>pHash Hamming distance: <strong>{findings.phash_hamming_distance ?? "unavailable"}</strong></span>
              <span>Dimensions: <strong>{findings.dimensions_match === null ? "incomplete" : findings.dimensions_match ? "match" : "differ"}</strong></span>
              <span>File format: <strong>{findings.format_match ? "match" : "differ"}</strong></span>
            </div>
            <div className="provenance-image-grid">
              {comparison.images.map(image => (
                <article className="provenance-image-card" key={image.id}>
                  <img src={`${API_URL}/api/files/${image.id}/image`} alt={image.original_name} />
                  <h4>{image.original_name}</h4>
                  <dl>
                    <dt>SHA-256</dt><dd className="hash">{image.sha256 || "Unavailable"}</dd>
                    <dt>pHash</dt><dd className="hash">{image.phash || "Unavailable"}</dd>
                    <dt>Dimensions</dt><dd>{image.width && image.height ? `${image.width} × ${image.height}` : "Unavailable"}</dd>
                    <dt>File size / format</dt><dd>{image.file_size} bytes · {image.format || "Unavailable"}</dd>
                    <dt>Application upload time</dt><dd>{formatTimestamp(image.uploaded_at)}</dd>
                    <dt>EXIF capture time</dt><dd>{image.exif_timestamps.capture || "Not recorded"}</dd>
                    <dt>EXIF digitized time</dt><dd>{image.exif_timestamps.digitized || "Not recorded"}</dd>
                    <dt>EXIF modification time</dt><dd>{image.exif_timestamps.exif_modified || "Not recorded"}</dd>
                    <dt>Source file modification time</dt><dd>Unavailable from stored upload</dd>
                    <dt>EXIF metadata</dt>
                    <dd>{image.exif_status === "missing" ? "No EXIF metadata recorded" : image.exif_status === "invalid" ? "Stored EXIF metadata is invalid" : `${Object.keys(image.exif).length} field(s)`}</dd>
                  </dl>
                  {image.exif_status === "present" && Object.keys(image.exif).length > 0 && (
                    <details className="provenance-exif">
                      <summary>View available EXIF fields</summary>
                      <dl>{Object.entries(image.exif).map(([name, value]) => <ReactExifField key={name} name={name} value={value} />)}</dl>
                    </details>
                  )}
                </article>
              ))}
            </div>
            <div className="notice provenance-warning">
              Hash distance, resolution, file size, format, EXIF, and upload timestamps do not by themselves establish which image is original. Metadata may be missing, changed, or copied. PIXELTRACE does not independently verify external source or chain-of-custody records.
            </div>
            <form className="provenance-assessment-form" onSubmit={submitAssessment}>
              <h4>Record investigator assessment</h4>
              <p>Classifications are investigator decisions, not automated originality scores.</p>
              <div className="provenance-form-grid">
                <label><span>Finding</span><select value={classification} onChange={event => setClassification(event.target.value)}>
                  {CLASSIFICATIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select></label>
                <label><span>Investigator</span><input value={investigator} onChange={event => setInvestigator(event.target.value)} required minLength={2} maxLength={100} /></label>
                <label><span>Documented source image</span><select value={sourceEvidenceId} required={classification === "verified_provenance"} onChange={event => setSourceEvidenceId(event.target.value)}>
                  <option value="">Not specified</option>
                  {comparison.images.map(image => <option key={image.id} value={image.id}>{image.original_name}</option>)}
                </select></label>
                <label><span>Trusted source record reference</span><input value={trustedSourceReference} onChange={event => setTrustedSourceReference(event.target.value)} required={sourceRequired} maxLength={1000} placeholder="Case, archive, or acquisition record" /></label>
              </div>
              <label className="provenance-block-label"><span>Documented chain of custody / source details</span><textarea value={chainOfCustodyNotes} onChange={event => setChainOfCustodyNotes(event.target.value)} required={sourceRequired} maxLength={4000} rows={3} /></label>
              <label className="provenance-block-label"><span>Decision and supporting information</span><textarea value={decisionNotes} onChange={event => setDecisionNotes(event.target.value)} required minLength={5} maxLength={4000} rows={4} /></label>
              <button className="button primary" type="submit" disabled={saving}>{saving ? "Recording..." : "Record Assessment"}</button>
            </form>
            <section className="provenance-assessment-history">
              <h4>Recorded decisions</h4>
              {comparison.assessments.length ? comparison.assessments.map(item => (
                <article className="provenance-assessment-record" key={item.id}>
                  <div><strong>{classificationLabel(item.classification)}</strong><small>{item.investigator} · {formatTimestamp(item.created_at)}</small></div>
                  <p>{item.decision_notes}</p>
                  {item.source_evidence_id && <small>Documented source: Evidence #{item.source_evidence_id} · {item.trusted_source_reference}</small>}
                  {item.chain_of_custody_notes && <small>Source / custody notes: {item.chain_of_custody_notes}</small>}
                </article>
              )) : <div className="empty">No investigator assessment has been recorded for this pair.</div>}
            </section>
          </>}
    </section>
  );
}

function ReactExifField({ name, value }) {
  return <Fragment><dt>{name}</dt><dd>{String(value)}</dd></Fragment>;
}
