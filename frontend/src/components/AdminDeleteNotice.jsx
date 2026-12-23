import { Lock, LogOut } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function AdminDeleteNotice() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (user?.role === "admin") return null;

  return (
    <div className="admin-lock-banner" role="status">
      <Lock size={16} />
      <div>
        <strong>Signed in as Analyst ({user?.username}) — Delete actions are locked</strong>
        <small>
          Only an <strong>Administrator</strong> account can permanently delete evidence payloads, findings, clusters, analysis sessions, history, or reports.
        </small>
      </div>
      <button
        className="button ghost compact"
        type="button"
        onClick={() => {
          logout();
          navigate("/login", { replace: true });
        }}
      >
        <LogOut size={14} />Switch Account
      </button>
    </div>
  );
}
