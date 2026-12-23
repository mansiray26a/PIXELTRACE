import { useState } from "react";
import { Fingerprint, UploadCloud } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { api } from "../services/api";
import { notifyDataChanged } from "../utils/workspaceEvents";

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const MAX_FILE_COUNT = 50;
const MAX_BATCH_SIZE = 100 * 1024 * 1024;

export default function UploadPage() {
  const [files, setFiles] = useState([]);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const addFiles = selected => {
    const valid = Array.from(selected);
    const invalid = valid.filter(file => file.size > MAX_FILE_SIZE);
    const batchTooLarge = valid.reduce((total, file) => total + file.size, 0) > MAX_BATCH_SIZE;
    if (invalid.length || valid.length > MAX_FILE_COUNT || batchTooLarge) {
      setStatus("Selection rejected. Choose up to 50 evidence files, 25 MB each, and 100 MB total.");
    } else {
      setStatus("");
      setFiles(valid);
    }
  };

  const upload = async () => {
    if (!files.length) return setStatus("Select at least one evidence file.");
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
      notifyDataChanged("evidence");
    } catch (error) {
      setStatus(error.response?.data?.detail || "Upload failed. Check the backend connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppLayout>
      <PageTitle
        eyebrow="WORKSPACE / INTAKE"
        title="Upload Evidence"
        description="Register source files, capture integrity hashes, and preserve the original payloads in the configured workspace."
      />
      <section className="upload-layout">
        <label
          className={dragging ? "dropzone dragging" : "dropzone"}
          onDragOver={event => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={event => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}
        >
          <UploadCloud size={38} /><h3>Drop evidence files here</h3>
          <p>Images receive pHash analysis; other formats are SHA-256 exact-match only · 25 MB per file</p>
          <input type="file" multiple onChange={event => addFiles(event.target.files)} />
          <span className="button ghost">Select files</span>
        </label>
        <aside className="panel"><h3>Ready to upload</h3>
          {files.map((file, index) => <div className="file-row" key={`${file.name}-${index}`}><Fingerprint size={16} /><div><strong>{file.name}</strong><small>{(file.size / 1024 / 1024).toFixed(2)} MB · {file.type || "Content type detected by server"}</small></div></div>)}
          {!files.length && <div className="empty">No files selected.</div>}
          <button className="button primary full" disabled={busy} onClick={upload}>{busy ? `Uploading ${progress}%` : "Upload Evidence"}</button>
          {busy && <div className="progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin="0" aria-valuemax="100"><span style={{ width: `${progress}%` }} /></div>}
          {status && <div className="status-message">{status}</div>}
        </aside>
      </section>
    </AppLayout>
  );
}
