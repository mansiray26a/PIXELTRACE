import { useCallback, useEffect, useState } from "react";
import { Check, Clock3, RefreshCw, UserCheck } from "lucide-react";
import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";
import { api } from "../services/api";
import { formatTimestamp } from "../utils/dateTime";

export default function AccessRequestsPage() {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [approvingId, setApprovingId] = useState(null);
  const [notice, setNotice] = useState(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const { data } = await api.get("/api/auth/registrations/pending");
      setRequests(data.items);
    } catch (error) {
      setRequests([]);
      setNotice({
        type: "error",
        message: error.response?.data?.detail || "Could not load access requests. Check the API connection.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const approve = async request => {
    const confirmed = window.confirm(
      `Approve ${request.username} as an analyst? This grants access to the evidence workspace but not administrator operations.`,
    );
    if (!confirmed) return;

    setApprovingId(request.id);
    setNotice(null);
    try {
      await api.post(`/api/auth/registrations/${request.id}/approve`);
      setRequests(current => current.filter(item => item.id !== request.id));
      setNotice({ type: "success", message: `${request.username} was approved as an analyst.` });
    } catch (error) {
      setNotice({
        type: "error",
        message: error.response?.data?.detail || "Approval failed. The account was not activated.",
      });
    } finally {
      setApprovingId(null);
    }
  };

  return (
    <AppLayout>
      <PageTitle
        eyebrow="ACCESS CONTROL"
        title="Account Requests"
        description="Review legacy pending analyst access requests. Newly registered analyst accounts are active immediately."
        action={<button className="button ghost" type="button" onClick={loadRequests} disabled={loading}><RefreshCw size={15} />Refresh</button>}
      />
      <p className="access-requests-intro">Review registration requests. Approved accounts receive analyst permissions only; administrator privileges are never self-assigned.</p>
      {notice && <div className={`history-notice ${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>{notice.message}</div>}

      <section className="access-requests-panel panel" aria-label="Pending account requests">
        {loading ? (
          <div className="empty"><Clock3 size={18} /> Loading account requests...</div>
        ) : requests.length ? (
          <div className="access-request-list">
            {requests.map(request => (
              <article className="access-request-row" key={request.id}>
                <div className="access-request-identity">
                  <span className="access-request-icon"><UserCheck size={17} /></span>
                  <div><strong>{request.username}</strong><small>Requested {formatTimestamp(request.created_at)}</small></div>
                </div>
                <span className="badge account-pending">Pending approval</span>
                <button
                  className="button primary"
                  type="button"
                  onClick={() => approve(request)}
                  disabled={approvingId !== null}
                >
                  <Check size={15} />{approvingId === request.id ? "Approving..." : "Approve analyst"}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty"><Check size={18} />No pending account requests.</div>
        )}
      </section>
    </AppLayout>
  );
}
