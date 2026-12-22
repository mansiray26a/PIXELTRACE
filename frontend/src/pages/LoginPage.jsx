import { useState } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import AuthBrand from "../components/AuthBrand";
import { useAuth } from "../context/AuthContext";

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
      <AuthBrand />
      <section className="login-card">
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
            minLength={6}
            maxLength={64}
            disabled={busy}
          />
          <div className="login-password-label-row">
            <label htmlFor="login-password">Password</label>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>
          <div className="login-password-field">
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
              minLength={6}
              maxLength={128}
              disabled={busy}
            />
            <button
              className="password-visibility-toggle"
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword(visible => !visible)}
              disabled={busy}
            >
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          <button className="button primary full" type="submit" disabled={busy}>
            {busy ? "Authenticating..." : "Sign in"}
          </button>
        </form>
        <p className="auth-switch-prompt">New to PIXELTRACE? <Link to="/register">Register now</Link></p>
        <p className="login-security-note">Access tokens expire automatically. Use HTTPS whenever the API is not confined to localhost.</p>
      </section>
    </main>
  );
}
