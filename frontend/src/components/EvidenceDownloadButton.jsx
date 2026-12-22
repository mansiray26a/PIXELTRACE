import { useState } from "react";
import { Download } from "lucide-react";
import { api } from "../services/api";

export default function EvidenceDownloadButton({ evidence, className = "button ghost compact" }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const download = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.get(`/api/files/${evidence.id}/download`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = evidence.original_name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Could not download this evidence payload.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="evidence-download">
      <button className={className} type="button" disabled={busy || evidence.storage_status !== "active"} onClick={download}>
        <Download size={14} />{busy ? "Preparing…" : "Download"}
      </button>
      {error && <small className="evidence-download-error" role="alert">{error}</small>}
    </span>
  );
}
