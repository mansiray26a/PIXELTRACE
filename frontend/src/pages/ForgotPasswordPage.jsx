import { KeyRound, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import AuthBrand from "../components/AuthBrand";

export default function ForgotPasswordPage() {
  return (
    <main className="login-page">
      <AuthBrand />
      <section className="login-card recovery-card">
        <div className="login-heading">
          <span className="eyebrow"><ShieldCheck size={15} /> ACCOUNT RECOVERY</span>
          <h1>Forgot password?</h1>
          <p>PIXELTRACE accounts are managed by the workspace administrator.</p>
        </div>
        <div className="recovery-instructions" role="status">
          <KeyRound size={20} />
          <p>Contact your PIXELTRACE administrator to reset your password. For security, password resets are not sent by email from this installation.</p>
        </div>
        <Link className="button primary full recovery-return" to="/login">Return to sign in</Link>
        <p className="auth-switch-prompt">New to PIXELTRACE? <Link to="/register">Request an account</Link></p>
      </section>
    </main>
  );
}
