import { useNavigate } from "react-router-dom";
import { ArrowLeftRight, BarChart3, CircleGauge, Fingerprint, ShieldCheck } from "lucide-react";

export default function LandingPage() {
  const navigate = useNavigate();
  return (
    <main className="landing">
      <nav className="landing-nav">
        <div className="brand"><span className="brand-mark"><Fingerprint size={22} /></span><span><strong>PIXELTRACE</strong><small>FORENSIC IMAGING</small></span></div>
        <button onClick={() => navigate("/dashboard")} className="button ghost">Open Investigation</button>
      </nav>
      <section className="hero">
        <div className="eyebrow"><ShieldCheck size={15} /> Digital evidence intelligence</div>
        <h1>See Beyond<br />the <em>Pixels.</em></h1>
        <p>PIXELTRACE identifies exact duplicates and visually similar images for controlled, investigator-led forensic review.</p>
        <button onClick={() => navigate("/dashboard")} className="button primary">Open Investigation <ArrowLeftRight size={17} /></button>
      </section>
      <section className="feature-grid">
        <article><Fingerprint /><h3>Exact matching</h3><p>SHA-256 identifies byte-for-byte duplicates regardless of filename.</p></article>
        <article><CircleGauge /><h3>Visual similarity</h3><p>Perceptual hashing surfaces resized or recompressed candidate matches.</p></article>
        <article><BarChart3 /><h3>Review-led analysis</h3><p>Potential matches require human review. Evidence is never deleted automatically.</p></article>
      </section>
      <footer className="landing-footer">PIXELTRACE <span>·</span> LOCAL-FIRST FORENSIC REVIEW <span>·</span> SEE BEYOND THE PIXELS</footer>
    </main>
  );
}
