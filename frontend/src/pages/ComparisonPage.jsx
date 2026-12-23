import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from "lucide-react";
import { useParams } from "react-router-dom";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import EvidenceDownloadButton from "../components/EvidenceDownloadButton";
import EvidenceImage from "../components/EvidenceImage";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

function clueTag(label, tone = "neutral") {
  return <span className={`clue-pill clue-${tone}`}>{label}</span>;
}

export default function ComparisonPage() {
  const { a, b } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    setError("");
    api.get(`/api/provenance/compare/${a}/${b}`)
      .then(({ data: response }) => setData(response))
      .catch(err => setError(err.response?.data?.detail || "Could not load provenance comparison for both evidence records."))
      .finally(() => setLoading(false));
  }, [a, b]);

  const images = data?.images || [];
  const findings = data?.findings;
  const imgA = images[0];
  const imgB = images[1];

  const isExact = findings?.sha256_identical === true;
  const hasNearSimilarity = !isExact && findings?.phash_hamming_distance !== null && findings?.phash_hamming_distance <= 10;

  const pixelsA = imgA?.width && imgA?.height ? imgA.width * imgA.height : null;
  const pixelsB = imgB?.width && imgB?.height ? imgB.width * imgB.height : null;
  const timeA = imgA?.uploaded_at ? new Date(imgA.uploaded_at).getTime() : null;
  const timeB = imgB?.uploaded_at ? new Date(imgB.uploaded_at).getTime() : null;

  const resolutionClue = (pixelsA && pixelsB && pixelsA !== pixelsB)
    ? (pixelsA > pixelsB ? imgA.id : imgB.id)
    : null;
  const sizeClue = (imgA && imgB && imgA.file_size !== imgB.file_size)
    ? (imgA.file_size > imgB.file_size ? imgA.id : imgB.id)
    : null;
  const earlierUploadClue = (timeA && timeB && timeA !== timeB)
    ? (timeA < timeB ? imgA.id : imgB.id)
    : null;
  const exifA = imgA?.exif_timestamps?.capture || null;
  const exifB = imgB?.exif_timestamps?.capture || null;

  const investigatorConclusion = data?.conclusion?.investigator;

  return (
    <AppLayout>
      <PageTitle
        eyebrow="ANALYSIS / ORIGINAL VS COPY"
        title="Original vs Copy Comparison"
        description="Side-by-side cryptographic, perceptual, and metadata comparison. Technical clues help investigators — they do not automatically prove which file is 'original' or 'fake'."
      />
      {error && <div className="status-message" role="alert">{error}</div>}
      {loading ? (
        <div className="panel empty">Loading side-by-side forensic comparison…</div>
      ) : images.length === 2 ? (
        <>
          <section className={`verdict-banner ${isExact ? "verdict-exact" : hasNearSimilarity ? "verdict-near" : "verdict-distinct"}`}>
            {isExact ? <CheckCircle2 size={22} /> : hasNearSimilarity ? <AlertTriangle size={22} /> : <Info size={22} />}
            <div>
              <h2>
                {isExact
                  ? "Exact Duplicate — 100% Byte-for-Byte Identical"
                  : hasNearSimilarity
                    ? `Potential Copy / Visually Similar (${findings.phash_similarity_percent}% visual similarity · Hamming distance ${findings.phash_hamming_distance})`
                    : "Different Images — No Exact or Near-Duplicate Match"}
              </h2>
              <p>
                {isExact
                  ? "Both files share the exact same SHA-256 hash. Automated analysis cannot determine which file existed first or label either one as fake — inspect upload/source records and chain of custody."
                  : hasNearSimilarity
                    ? "The bytes differ (e.g., resizing, recompression, screenshot, or messaging-app forwarding). A similar copy is NOT automatically proof of manipulation or forgery."
                    : "Both SHA-256 and perceptual hash differ beyond the near-duplicate threshold."}
              </p>
              {investigatorConclusion && (
                <small className="verdict-investigator">
                  Investigator-recorded conclusion: <strong>{investigatorConclusion.classification.replaceAll("_", " ")}</strong>
                  {investigatorConclusion.candidate_original_evidence_id
                    ? ` · Designated source: E-${String(investigatorConclusion.candidate_original_evidence_id).padStart(6, "0")}`
                    : ""}
                  {investigatorConclusion.candidate_copy_evidence_id
                    ? ` · Possible copy: E-${String(investigatorConclusion.candidate_copy_evidence_id).padStart(6, "0")}`
                    : ""}
                </small>
              )}
            </div>
          </section>

          <section className="panel forensic-honesty-note">
            <ShieldAlert size={16} />
            <span>
              <strong>Why PixelTrace does not guess &quot;Original&quot; vs &quot;Fake&quot;:</strong>{" "}
              File size, dimensions, EXIF dates, and upload timestamps can be stripped, copied, or edited.
              The clues below indicate <em>possible</em> earlier/higher-quality versions for investigator verification only.
            </span>
          </section>

          <section className="compare">
            {images.map(file => (
              <article className="panel compare-card" key={file.id}>
                <div className="compare-card-top">
                  <span className="evidence-identifier">E-{String(file.id).padStart(6, "0")}</span>
                  <div className="compare-clues-row">
                    {isExact && clueTag("Exact bytes match", "exact")}
                    {resolutionClue === file.id && clueTag("Higher resolution clue", "clue")}
                    {sizeClue === file.id && clueTag("Larger file clue", "clue")}
                    {earlierUploadClue === file.id && clueTag("Uploaded earlier (workspace)", "muted")}
                    {investigatorConclusion?.candidate_original_evidence_id === file.id && clueTag("Investigator: Source", "exact")}
                    {investigatorConclusion?.candidate_copy_evidence_id === file.id && clueTag("Investigator: Copy", "warn")}
                  </div>
                </div>
                {file.format && file.storage_status === "active"
                  ? <EvidenceImage evidence={file} />
                  : <div className="provenance-preview-unavailable">{file.format ? "Payload unavailable" : "Opaque evidence file · exact-duplicate analysis only"}</div>}
                <h3>{file.original_name}</h3>
                {file.storage_status === "active" && <EvidenceDownloadButton evidence={file} />}
                <dl>
                  <dt>Format</dt><dd>{file.format || "Opaque file (exact-only)"}</dd>
                  <dt>Dimensions</dt><dd>{file.width && file.height ? `${file.width} × ${file.height} px` : "Not applicable"}</dd>
                  <dt>File Size</dt><dd>{(file.file_size / 1024).toFixed(1)} KB ({file.file_size.toLocaleString()} bytes)</dd>
                  <dt>Uploaded (IST)</dt><dd>{formatTimestamp(file.uploaded_at)} <small className="muted">(intake time only)</small></dd>
                  <dt>EXIF Capture Time</dt><dd>{file.exif_timestamps?.capture || "Missing / stripped"}</dd>
                  <dt>Editing Software</dt><dd>{file.software_signature || "None recorded in EXIF"}</dd>
                  <dt>Camera</dt><dd>{[file.camera?.make, file.camera?.model].filter(Boolean).join(" ") || "Not recorded"}</dd>
                  <dt>SHA-256</dt><dd className="hash">{file.sha256}</dd>
                  <dt>pHash</dt><dd className="hash">{file.phash || "Not available"}</dd>
                </dl>
              </article>
            ))}
          </section>

          <section className="panel comparison-clue-table-panel">
            <h3>Side-by-Side Technical Clues Summary</h3>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Indicator</th>
                    <th>{imgA.original_name} (E-{imgA.id})</th>
                    <th>{imgB.original_name} (E-{imgB.id})</th>
                    <th>Interpretation</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>SHA-256 Match</strong></td>
                    <td className="hash">{imgA.sha256.slice(0, 14)}...</td>
                    <td className="hash">{imgB.sha256.slice(0, 14)}...</td>
                    <td>{isExact ? "Byte-identical copy (direction unknown)" : "Different file bytes"}</td>
                  </tr>
                  <tr>
                    <td><strong>Resolution</strong></td>
                    <td>{imgA.width && imgA.height ? `${imgA.width} × ${imgA.height}` : "—"}</td>
                    <td>{imgB.width && imgB.height ? `${imgB.width} × ${imgB.height}` : "—"}</td>
                    <td>{resolutionClue ? `Higher resolution: E-${resolutionClue} (clue only)` : "Equal / unavailable"}</td>
                  </tr>
                  <tr>
                    <td><strong>File Size</strong></td>
                    <td>{(imgA.file_size / 1024).toFixed(1)} KB</td>
                    <td>{(imgB.file_size / 1024).toFixed(1)} KB</td>
                    <td>{sizeClue ? `Larger file: E-${sizeClue} (less compression clue)` : "Identical size"}</td>
                  </tr>
                  <tr>
                    <td><strong>EXIF Capture Date</strong></td>
                    <td>{exifA || "Missing"}</td>
                    <td>{exifB || "Missing"}</td>
                    <td>{exifA && exifB ? (exifA === exifB ? "Identical EXIF timestamp" : "Timestamps differ (unverified)") : "Missing EXIF — cannot establish order"}</td>
                  </tr>
                  <tr>
                    <td><strong>Upload Time (IST)</strong></td>
                    <td>{formatTimestamp(imgA.uploaded_at)}</td>
                    <td>{formatTimestamp(imgB.uploaded_at)}</td>
                    <td>{earlierUploadClue ? `Uploaded first to workspace: E-${earlierUploadClue}` : "Same time"} (not capture order)</td>
                  </tr>
                  <tr>
                    <td><strong>Editing Software</strong></td>
                    <td>{imgA.software_signature || "None recorded"}</td>
                    <td>{imgB.software_signature || "None recorded"}</td>
                    <td>Software tags can be removed or added</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </AppLayout>
  );
}
