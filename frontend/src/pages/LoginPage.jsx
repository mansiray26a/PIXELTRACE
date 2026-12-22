import { useState } from "react";
import { Fingerprint, ShieldCheck } from "lucide-react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/dashboard" replace />;

  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username.trim(), password);
      navigate(location.state?.from?.pathname || "/dashboard", { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.detail || "Could not sign in. Check your credentials and API connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <section className="login-card">
        <Link to="/" className="brand login-brand">
          <span className="brand-mark"><Fingerprint size={22} /></span>
          <span><strong>PIXELTRACE</strong><small>FORENSIC IMAGING</small></span>
        </Link>
        <div className="login-heading">
          <span className="eyebrow"><ShieldCheck size={15} /> SECURE INVESTIGATOR ACCESS</span>
          <h1>Sign in</h1>
          <p>Authenticate to access evidence and investigation records.</p>
        </div>
        {error && <div className="status-message" role="alert">{error}</div>}
        <form onSubmit={submit} className="login-form">
          <label htmlFor="login-username">Username</label>
          <input
            id="login-username"
            autoComplete="username"
            value={username}
            onChange={event => setUsername(event.target.value)}
            required
            maxLength={255}
            disabled={busy}
          />
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            required
            maxLength={1024}
            disabled={busy}
          />
          <button className="button primary full" type="submit" disabled={busy}>
            {busy ? "Authenticating..." : "Sign in"}
          </button>
        </form>
        <p className="login-security-note">Access tokens expire automatically. Use HTTPS whenever the API is not confined to localhost.</p>
      </section>
    </main>
  );
}
