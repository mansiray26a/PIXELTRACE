import { useEffect, useState } from "react";
import { api } from "../services/api";

export default function EvidenceImage({ evidence, className = "evidence-image" }) {
  const [source, setSource] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setSource("");
    setUnavailable(false);
    if (!evidence?.id || !evidence.format || evidence.storage_status !== "active") {
      setUnavailable(true);
      return () => { active = false; };
    }

    api.get(`/api/files/${evidence.id}/image`, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setSource(objectUrl);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [evidence?.id, evidence?.format, evidence?.storage_status]);

  if (source) return <img className={className} src={source} alt={evidence.original_name} />;
  return (
    <div className="provenance-preview-unavailable" role="status">
      {unavailable ? "Image preview unavailable" : "Loading evidence preview…"}
    </div>
  );
}
