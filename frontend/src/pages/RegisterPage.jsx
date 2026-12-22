import { useState } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import AuthBrand from "../components/AuthBrand";
import { api } from "../services/api";

function errorMessage(error) {
  const detail = error.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map(item => item.msg).filter(Boolean);
    if (messages.length) return messages.join(". ");
  }
  return "Could not submit registration. Check the backend connection and try again.";
}

export default function RegisterPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      await api.post("/api/auth/register", { username: username.trim(), password });
      setSubmitted(true);
      setPassword("");
      setConfirmPassword("");
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page">
      <AuthBrand />
      <section className="login-card">
        <div className="login-heading">
          <span className="eyebrow"><ShieldCheck size={15} /> INVESTIGATOR ACCOUNT REQUEST</span>
          <h1>Create an account</h1>
          <p>Request analyst access to the PIXELTRACE evidence workspace.</p>
        </div>

        {submitted ? (
          <div className="registration-success" role="status">
            <strong>Request submitted</strong>
            <p>An administrator must approve your analyst account before you can sign in.</p>
            <button className="button primary full" type="button" onClick={() => navigate("/login")}>Return to sign in</button>
          </div>
        ) : (
          <>
            {error && <div className="status-message" role="alert">{error}</div>}
            <form onSubmit={submit} className="login-form">
              <label htmlFor="register-username">Username</label>
              <input
                id="register-username"
                aria-describedby="register-username-help"
                autoComplete="username"
                value={username}
                onChange={event => setUsername(event.target.value)}
                required
                minLength={3}
                maxLength={64}
                disabled={busy}
              />
              <p className="registration-field-help" id="register-username-help">3–64 letters, numbers, periods, underscores, or hyphens.</p>
              <label htmlFor="register-password">Password</label>
              <div className="login-password-field">
                <input
                  id="register-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  required
                  minLength={12}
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
              <label htmlFor="register-confirm-password">Confirm password</label>
              <div className="login-password-field">
                <input
                  id="register-confirm-password"
                  type={showConfirmation ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={event => setConfirmPassword(event.target.value)}
                  required
                  minLength={12}
                  maxLength={128}
                  disabled={busy}
                />
                <button
                  className="password-visibility-toggle"
                  type="button"
                  aria-label={showConfirmation ? "Hide confirmation password" : "Show confirmation password"}
                  aria-pressed={showConfirmation}
                  onClick={() => setShowConfirmation(visible => !visible)}
                  disabled={busy}
                >
                  {showConfirmation ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              <p className="registration-password-help">Use at least 12 characters. New accounts are analyst-only and require administrator approval.</p>
              <button className="button primary full" type="submit" disabled={busy}>
                {busy ? "Submitting request..." : "Register"}
              </button>
            </form>
          </>
        )}

        <p className="auth-switch-prompt">Already have an account? <Link to="/login">Sign in</Link></p>
        <p className="login-security-note">Access is recorded and role-restricted. Do not reuse a password from another service.</p>
      </section>
    </main>
  );
}
