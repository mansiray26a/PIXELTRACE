import { useState } from "react";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

export default function DuplicateReviewControls({ analysisId, result, onReviewed }) {
  const [notes, setNotes] = useState(result.review_notes || "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const recordDecision = async decision => {
    if (notes.trim().length < 5) {
      setNotice("Add at least five characters of review notes.");
      return;
    }
    setBusy(true);
    setNotice("");
    try {
      const { data } = await api.patch(
        `/api/analysis/${analysisId}/results/${result.id}/review`,
        { decision, notes },
      );
      onReviewed(data);
    } catch (requestError) {
      setNotice(requestError.response?.data?.detail || "Could not save the investigator review.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="duplicate-review-controls">
      {result.reviewed && <div className="duplicate-review-record" role="status">
        <strong>{result.review_decision === "confirmed_duplicate" ? "Investigator confirmed duplicate" : "Investigator marked not duplicate"}</strong>
        <small>{result.reviewed_by} · {formatTimestamp(result.reviewed_at)}</small>
        <p>{result.review_notes}</p>
        <small>Updating this decision appends another audit event; the prior audit entry is retained.</small>
      </div>}
      <label>
        <span>Investigator review notes</span>
        <textarea
          value={notes}
          onChange={event => setNotes(event.target.value)}
          minLength={5}
          maxLength={4000}
          rows={2}
          required
          disabled={busy}
          aria-label="Investigator review notes"
        />
      </label>
      <div className="duplicate-review-actions">
        <button className="button primary compact" type="button" disabled={busy} onClick={() => recordDecision("confirmed_duplicate")}>
          Confirm Duplicate
        </button>
        <button className="button ghost compact" type="button" disabled={busy} onClick={() => recordDecision("not_duplicate")}>
          Mark Not Duplicate
        </button>
        {busy && <small>Saving review…</small>}
      </div>
      {notice && <small className="duplicate-review-error" role="alert">{notice}</small>}
    </div>
  );
}
