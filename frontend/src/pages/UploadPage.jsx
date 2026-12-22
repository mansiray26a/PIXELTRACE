import { useState } from "react";
import { Fingerprint, UploadCloud } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { api } from "../services/api";

const ACCEPTED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"]);
const MAX_FILE_SIZE = 25 * 1024 * 1024;

export default function UploadPage() {
  const [files, setFiles] = useState([]);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const addFiles = selected => {
    const valid = Array.from(selected);
    const invalid = valid.filter(file => {
      const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
      return !ACCEPTED_EXTENSIONS.has(extension) || file.size > MAX_FILE_SIZE;
    });
    if (invalid.length) {
      setStatus("Some files were rejected. Choose supported image files no larger than 25 MB each.");
    } else {
      setStatus("");
      setFiles(valid);
    }
  };

  const upload = async () => {
    if (!files.length) return setStatus("Select at least one supported image.");
    setBusy(true);
    setProgress(0);
    const form = new FormData();
    files.forEach(file => form.append("files", file));
    try {
      const { data } = await api.post("/api/files/upload", form, {
        onUploadProgress: event => setProgress(event.total ? Math.round((event.loaded * 100) / event.total) : 0),
      });
      setStatus(`${data.uploaded} file(s) uploaded and hashed successfully.`);
      setFiles([]);
    } catch (error) {
      setStatus(error.response?.data?.detail || "Upload failed. Check the backend connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout>
      <PageTitle eyebrow="EVIDENCE INTAKE" title="Evidence Upload" />
      <section className="upload-layout">
        <label
          className={dragging ? "dropzone dragging" : "dropzone"}
          onDragOver={event => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}
        >
          <UploadCloud size={38} /><h3>Drop evidence images here</h3>
          <p>JPG, JPEG, PNG, WEBP, BMP, TIFF · 25 MB per file</p>
          <input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.bmp,.tiff,.tif" onChange={event => addFiles(event.target.files)} />
          <span className="button ghost">Select files</span>
        </label>
        <aside className="panel"><h3>Ready to upload</h3>
          {files.map((file, index) => <div className="file-row" key={`${file.name}-${index}`}><Fingerprint size={16} /><div><strong>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB · {file.type || "image"}</small></div></div>)}
          {!files.length && <div className="empty">No files selected.</div>}
          <button className="button primary full" disabled={busy} onClick={upload}>{busy ? `Uploading ${progress}%` : "Upload Evidence"}</button>
          {busy && <div className="progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin="0" aria-valuemax="100"><span style={{ width: `${progress}%` }} /></div>}
          {status && <div className="status-message">{status}</div>}
        </aside>
      </section>
    </AppLayout>
  );
}
