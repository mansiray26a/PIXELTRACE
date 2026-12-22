import { Fragment, useEffect, useRef, useState } from "react";
import { API_URL, api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

const CLASSIFICATIONS = [
  { value: "likely_original_source", label: "Likely Original Source" },
  { value: "likely_derived_copy", label: "Likely Derived Copy" },
  { value: "insufficient_evidence", label: "Insufficient Evidence" },
  { value: "verified_provenance", label: "Verified Provenance" },
  { value: "likely_derivative", label: "Likely Derivative" },
  { value: "undetermined", label: "Undetermined" },
];

const classificationLabel = value =>
  value === "exact_duplicate"
    ? "Exact Duplicate"
    : CLASSIFICATIONS.find(item => item.value === value)?.label || value;

export default function OriginalCopyAnalysis({ files, results = [], analysis = null }) {
  return (
    <section className="panel provenance-panel">
      <div className="analysis-section-heading">
        <div>
          <h3>Originality &amp; Provenance Analysis</h3>
          <p>Review every detected pair and record an investigator conclusion. PIXELTRACE does not assign originality or confidence scores.</p>
        </div>
      </div>
      {results.length ? <div className="originality-pair-list">
        {results.map(result => (
          <PairAssessmentPanel
            key={result.id}
            files={files}
            result={result}
            analysisHashSize={analysis?.hash_size}
          />
        ))}
      </div> : <div className="empty">No detected duplicate pairs in the latest analysis. You can still compare a selected evidence pair below.</div>}
      <details className="manual-provenance-review">
        <summary>Compare another evidence pair manually</summary>
        {files.length < 2
          ? <div className="empty">Upload at least two images to compare provenance indicators.</div>
          : <PairAssessmentPanel files={files} />}
      </details>
    </section>
  );
}

function PairAssessmentPanel({ files, result = null, analysisHashSize = null }) {
  const [pair, setPair] = useState({
    a: result ? String(result.evidence_a_id) : "",
    b: result ? String(result.evidence_b_id) : "",
  });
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
    if (result) {
      setPair({ a: String(result.evidence_a_id), b: String(result.evidence_b_id) });
      return;
    }
    setPair(current => {
      const currentIds = new Set(files.map(file => String(file.id)));
      const a = currentIds.has(current.a) ? current.a : String(files[0]?.id || "");
      const b = currentIds.has(current.b) && current.b !== a
        ? current.b
        : String(files.find(file => String(file.id) !== a)?.id || "");
      return { a, b };
    });
  }, [files, result]);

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
  const analysisScore = result?.similarity_percent;
  const score = analysisScore ?? findings?.phash_similarity_percent;
  const distance = result?.hamming_distance ?? findings?.phash_hamming_distance;
  const latestAssessment = comparison?.assessments?.[0] || null;
  const conclusion = comparison?.conclusion;
  const investigatorConclusion = conclusion?.investigator;
  const sourceImage = investigatorConclusion?.candidate_original_evidence_id
    ? comparison?.images.find(image => image.id === investigatorConclusion.candidate_original_evidence_id)
    : null;
  const possibleDerivative = investigatorConclusion?.candidate_copy_evidence_id
    ? comparison?.images.find(image => image.id === investigatorConclusion.candidate_copy_evidence_id)
    : null;
  const missingInformation = conclusion?.missing_information || [];

  return (
    <article className={`originality-pair-card ${result ? "detected-pair-card" : "manual-pair-card"}`}>
      {result ? <header className="originality-pair-header">
        <div>
          <span className={`badge ${result.classification}`}>{result.classification.replaceAll("_", " ")}</span>
          <h4>{comparison?.images?.[0]?.original_name || `Evidence #${result.evidence_a_id}`} ↔ {comparison?.images?.[1]?.original_name || `Evidence #${result.evidence_b_id}`}</h4>
        </div>
        <div className="originality-pair-metrics">
          <span>{result ? `Analysis pHash distance${analysisHashSize ? ` (${analysisHashSize}×${analysisHashSize})` : ""}` : "pHash distance"} <strong>{distance ?? "Unavailable"}</strong></span>
          <span>{result ? "Analysis similarity" : "pHash similarity"} <strong>{score === null || score === undefined ? "Unavailable" : `${score}%`}</strong></span>
        </div>
      </header> : <div className="provenance-selectors">
        <label><span>Image A</span><select value={pair.a} disabled={saving} onChange={event => {
          setSourceEvidenceId("");
          setNotice("");
          setPair(current => ({ ...current, a: event.target.value }));
        }}>
          <option value="">Select evidence</option>
          {files.map(file => <option key={file.id} value={file.id} disabled={String(file.id) === pair.b}>{file.original_name} · #{file.id}</option>)}
        </select></label>
        <label><span>Image B</span><select value={pair.b} disabled={saving} onChange={event => {
          setSourceEvidenceId("");
          setNotice("");
          setPair(current => ({ ...current, b: event.target.value }));
        }}>
          <option value="">Select evidence</option>
          {files.map(file => <option key={file.id} value={file.id} disabled={String(file.id) === pair.a}>{file.original_name} · #{file.id}</option>)}
        </select></label>
      </div>}
      {error && <div className="status-message" role="alert">{error}</div>}
      {notice && <div className="history-notice success" role="status">{notice}</div>}
      {loading ? <div className="empty">Loading comparison evidence…</div>
        : comparison && <>
          <div className="provenance-findings">
            <span>SHA-256: <strong>{findings.sha256_identical ? "identical bytes" : "different bytes"}</strong></span>
            <span>pHash Hamming distance: <strong>{distance ?? "unavailable"}</strong></span>
            <span>Analysis similarity: <strong>{analysisScore === null || analysisScore === undefined ? "unavailable" : `${analysisScore}%`}</strong></span>
            <span>Stored pHash similarity: <strong>{findings.phash_similarity_percent === null || findings.phash_similarity_percent === undefined ? "unavailable" : `${findings.phash_similarity_percent}%`}</strong></span>
            <span>Dimensions: <strong>{findings.dimensions_match === null ? "incomplete" : findings.dimensions_match ? "match" : "differ"}</strong></span>
            <span>File format: <strong>{findings.format_match ? "match" : "differ"}</strong></span>
            <span>JPEG quantization tables: <strong>{findings.jpeg_quantization_tables_match === null ? "unavailable" : findings.jpeg_quantization_tables_match ? "match" : "differ"}</strong></span>
          </div>
          <div className="provenance-image-grid">
            {comparison.images.map(image => (
              <article className="provenance-image-card" key={image.id}>
                {image.storage_status === "active"
                  ? <EvidencePreview image={image} />
                  : <div className="provenance-preview-unavailable">Image payload unavailable · {image.storage_status}</div>}
                <h4>{image.original_name}</h4>
                <dl>
                  <dt>SHA-256</dt><dd className="hash">{image.sha256 || "Unavailable"}</dd>
                  <dt>pHash</dt><dd className="hash">{image.phash || "Unavailable"}</dd>
                  <dt>Resolution</dt><dd>{image.width && image.height ? `${image.width} × ${image.height}` : "Unavailable"}</dd>
                  <dt>File size / format</dt><dd>{image.file_size} bytes · {image.format || "Unavailable"}</dd>
                  <dt>Camera make / model</dt><dd>{[image.camera.make, image.camera.model].filter(Boolean).join(" · ") || "Not recorded"}</dd>
                  <dt>Editing software signature</dt><dd>{image.software_signature || "Not recorded"}</dd>
                  <dt>Application upload time</dt><dd>{formatTimestamp(image.uploaded_at)}</dd>
                  <dt>EXIF capture time</dt><dd>{image.exif_timestamps.capture || "Not recorded"}</dd>
                  <dt>EXIF digitized time</dt><dd>{image.exif_timestamps.digitized || "Not recorded"}</dd>
                  <dt>EXIF modification time</dt><dd>{image.exif_timestamps.exif_modified || "Not recorded"}</dd>
                  <dt>Stored-copy creation time</dt><dd>{formatTimestamp(image.stored_payload_timestamps.creation) || "Unavailable"}</dd>
                  <dt>Stored-copy modification time</dt><dd>{formatTimestamp(image.stored_payload_timestamps.modification) || "Unavailable"}</dd>
                </dl>
                <p className="provenance-caveat">{image.stored_payload_timestamp_warning} Source-file system timestamps were not retained during upload.</p>
                <div className="image-provenance">
                  <strong>Available provenance</strong>
                  {image.provenance.length ? image.provenance.map((item, index) => (
                    <p key={`${item.created_at}-${index}`}>
                      {classificationLabel(item.classification)} · {item.trusted_source_reference || "No source reference"}
                      {item.chain_of_custody_notes ? ` · ${item.chain_of_custody_notes}` : ""}
                    </p>
                  )) : <p>No documented source designation is recorded for this image in this pair.</p>}
                </div>
                <details className="provenance-exif">
                  <summary>{image.exif_status === "present" ? `View EXIF metadata (${Object.keys(image.exif).length} fields)` : `EXIF metadata ${image.exif_status}`}</summary>
                  {image.exif_status === "present" && Object.keys(image.exif).length
                    ? <dl>{Object.entries(image.exif).map(([name, value]) => <ExifField key={name} name={name} value={value} />)}</dl>
                    : <p>No usable EXIF fields are available.</p>}
                </details>
                <details className="provenance-exif">
                  <summary>Compression and encoding characteristics</summary>
                  <dl>
                    <dt>Analysis status</dt><dd>{image.encoding_status}</dd>
                    <dt>Color mode</dt><dd>{image.encoding.color_mode || "Unavailable"}</dd>
                    <dt>Progressive encoding</dt><dd>{image.encoding.progressive === undefined ? "Unavailable" : image.encoding.progressive ? "Yes" : "No"}</dd>
                    <dt>ICC profile</dt><dd>{image.encoding.icc_profile_present === undefined ? "Unavailable" : image.encoding.icc_profile_present ? "Present" : "Not present"}</dd>
                    <dt>DPI metadata</dt><dd>{image.encoding.dpi ? String(image.encoding.dpi) : "Not recorded"}</dd>
                    <dt>JPEG quantization fingerprints</dt>
                    <dd className="hash">{JSON.stringify(image.encoding.jpeg_quantization_table_fingerprints || {})}</dd>
                    <dt>Encoder settings</dt><dd>{image.encoding.original_encoder_settings_recoverable ? "Recoverable" : "Not recoverable from stored image"}</dd>
                  </dl>
                  <p>Encoding indicators may show differences but cannot independently establish whether one file was derived from the other.</p>
                </details>
              </article>
            ))}
          </div>
          <section className="originality-result-panel">
            <h4>Final assessment</h4>
            <p><strong>Automated conclusion:</strong> {conclusion?.automated?.label || "Originality Undetermined — Insufficient Evidence"}</p>
            <p><strong>Automated confidence:</strong> {conclusion?.automated?.confidence?.level || "Not scored"} — {conclusion?.automated?.confidence?.explanation || "No validated source-direction model is available."}</p>
            {latestAssessment ? <>
              <p><strong>Investigator conclusion:</strong> {classificationLabel(investigatorConclusion?.classification || latestAssessment.classification)} · recorded by {latestAssessment.investigator} on {formatTimestamp(latestAssessment.created_at)}.</p>
              <p><strong>Candidate original source:</strong> {sourceImage ? `${sourceImage.original_name} (Evidence #${sourceImage.id}; investigator-designated)` : "Not identified."}</p>
              <p><strong>Candidate copy:</strong> {possibleDerivative ? `${possibleDerivative.original_name} (investigator-designated possible derivative)` : "Not identified."}</p>
              <p><strong>Supporting evidence:</strong> {latestAssessment.decision_notes}</p>
              {latestAssessment.trusted_source_reference && <p><strong>Trusted source record:</strong> {latestAssessment.trusted_source_reference} (investigator-supplied; not independently verified)</p>}
              {latestAssessment.chain_of_custody_notes && <p><strong>Chain of custody:</strong> {latestAssessment.chain_of_custody_notes}</p>}
            </> : <>
              <p><strong>Investigator conclusion:</strong> {findings.sha256_identical ? "Exact Duplicate — byte identity established; source direction is undetermined." : "Originality Undetermined — no investigator assessment is recorded."}</p>
              <p><strong>Candidate original / copy:</strong> Not identified from technical indicators alone.</p>
            </>}
            {conclusion?.supporting_technical_evidence?.length > 0 && <p><strong>Supporting technical evidence:</strong> {conclusion.supporting_technical_evidence.join(" ")}</p>}
            {conclusion?.contradictory_evidence?.length > 0 && <p><strong>Contradictory evidence:</strong> {conclusion.contradictory_evidence.join(" ")}</p>}
            {conclusion?.transformation_indicators?.length > 0 && <p><strong>Transformation indicators:</strong> {conclusion.transformation_indicators.join(", ")}. These indicators do not establish direction.</p>}
            <p><strong>Missing information:</strong> {missingInformation.length ? missingInformation.join(" ") : "No additional metadata gaps identified; external records still require independent verification."}</p>
            <p><strong>Uncertainty:</strong> {conclusion?.uncertainty || "No automated confidence percentage is generated. Similarity and metadata do not establish which image came first."}</p>
            {investigatorConclusion && <p><strong>Investigator confidence:</strong> {investigatorConclusion.confidence}</p>}
          </section>
          <div className="notice provenance-warning">
            Never identify an original solely from file size, resolution, timestamps, EXIF, or pHash similarity. A similar image is not, by itself, evidence that either image is fake or derived.
          </div>
          <form className="provenance-assessment-form" onSubmit={submitAssessment}>
            <h4>Record investigator assessment</h4>
            <p>Classifications are investigator decisions, not automated originality scores. Each submission is appended to the audit history; a newer assessment does not erase prior decisions.</p>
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
    </article>
  );
}

function EvidencePreview({ image }) {
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => setUnavailable(false), [image.id]);
  return unavailable
    ? <div className="provenance-preview-unavailable">Preview unavailable</div>
    : <img
      className="provenance-preview"
      src={`${API_URL}/api/files/${image.id}/image`}
      alt={image.original_name}
      onError={() => setUnavailable(true)}
    />;
}

function ExifField({ name, value }) {
  return <Fragment><dt>{name}</dt><dd>{String(value)}</dd></Fragment>;
}
