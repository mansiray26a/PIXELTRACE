import { useEffect, useState } from "react";
import {
  ArrowDownRight, ArrowRight, Check, ChevronRight, Clock3, Fingerprint,
  FileSearch, Hash, Image, LockKeyhole, Menu, ScanSearch, ShieldCheck, X,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

const navigation = [
  ["How it works", "how-it-works"],
  ["Capabilities", "capabilities"],
  ["Evidence Analysis", "evidence-analysis"],
  ["For Investigators", "for-investigators"],
];

const capabilities = [
  ["SHA-256 exact matching", "Find byte-identical files across different names and upload times."],
  ["Perceptual image hashing", "Surface visual candidates across supported resized or recompressed images."],
  ["Near-duplicate review", "Inspect Hamming distance and similarity as candidate evidence, not proof of origin."],
  ["Evidence clustering", "Group only recorded pairwise matches; no automatic transitive similarity claims."],
  ["Side-by-side comparison", "Review image details, cryptographic hashes and available metadata together."],
  ["Investigator decisions", "Record duplicate decisions and rationale in the application audit history."],
  ["Forensic audit trail", "Retain upload, analysis and review events separately from visible activity."],
  ["Evidence integrity", "Preserve original payloads until an administrator explicitly confirms deletion."],
];

function SampleImage({ variant = "a" }) {
  return (
    <svg className={`sample-image sample-image-${variant}`} viewBox="0 0 360 190" role="img" aria-label="Synthetic landscape used only for interface illustration">
      <rect width="360" height="190" fill="#1b161a" />
      <rect y="112" width="360" height="78" fill="#2a1c22" />
      <circle cx={variant === "a" ? "274" : "279"} cy="48" r="23" fill="#d9aab5" />
      <path d="M0 126 78 57l62 66 66-82 93 86 39-35 22 29v69H0Z" fill="#4b303a" />
      <path d="m0 151 92-47 61 49 71-45 89 47 47-31v66H0Z" fill="#36222b" />
      <path d="M34 190 96 114l53 76Zm170 0 46-77 57 77Z" fill="#21171c" opacity=".9" />
      <path d="M0 166h360M75 143v47m220-42v42" stroke="#b65a71" strokeOpacity=".38" strokeWidth="2" />
      {variant === "b" && <rect x="1" y="1" width="358" height="188" fill="#c21e48" opacity=".075" />}
    </svg>
  );
}

function ComparisonDemo({ compact = false }) {
  return (
    <div className={`landing-comparison${compact ? " landing-comparison-compact" : ""}`}>
      <header className="landing-comparison-header">
        <div><span className="landing-mono-label">PAIRWISE REVIEW</span><strong>Evidence comparison</strong></div>
        <span className="sample-label">ILLUSTRATIVE · NOT LIVE DATA</span>
      </header>
      <div className="landing-image-pair">
        {[["A", "PT-EVIDENCE-018", "source-frame.jpg"], ["B", "PT-EVIDENCE-042", "submitted-copy.jpg"]].map(([side, id, filename], index) => (
          <article className="landing-image-card" key={side}>
            <div className="landing-image-wrap"><SampleImage variant={index ? "b" : "a"} /><span>IMAGE {side}</span></div>
            <div className="landing-image-caption"><strong>{filename}</strong><small>{id} · 1920 × 1080</small></div>
          </article>
        ))}
      </div>
      <div className="landing-demo-result">
        <div className="landing-result-status"><span className="landing-status-dot" /><span>Potential near-duplicate</span><small>Example finding</small></div>
        <div className="landing-result-metrics">
          <span><small>SHA-256</small><strong>Different</strong></span>
          <span><small>pHash distance</small><strong>2 / 64</strong></span>
          <span><small>Similarity</small><strong>96.88%*</strong></span>
        </div>
      </div>
      <div className="landing-exact-rule">
        <span>EXACT DUPLICATE</span>
        <small>Equal SHA-256 hashes indicate identical file contents.</small>
      </div>
      <p className="landing-demo-footnote">*Synthetic interface example only. Similarity is not an originality probability or proof of authenticity.</p>
    </div>
  );
}

export default function LandingPage() {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 8);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    const previousThemeColor = themeColor?.content;
    let revealObserver;

    if ("IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            revealObserver.unobserve(entry.target);
          }
        });
      }, { threshold: 0.12, rootMargin: "0px 0px -24px 0px" });

      document.querySelectorAll(".landing-page > section:not(.landing-hero)").forEach(section => {
        section.classList.add("landing-reveal");
        revealObserver.observe(section);
      });
    }

    if (themeColor) themeColor.content = "#09090B";
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      revealObserver?.disconnect();
      if (themeColor && previousThemeColor) themeColor.content = previousThemeColor;
    };
  }, []);

  const closeMenu = () => setMenuOpen(false);

  return (
    <main className="landing-page" id="top">
      <header className={`landing-header${scrolled ? " is-scrolled" : ""}`}>
        <div className="landing-nav">
          <Link to="/" className="landing-brand" aria-label="PixelTrace home">
            <span className="landing-brand-mark"><Fingerprint size={22} strokeWidth={1.7} /></span>
            <span className="landing-brand-name">PIXELTRACE<span>FORENSIC EVIDENCE REVIEW</span></span>
          </Link>
          <nav id="landing-navigation" className={`landing-nav-links${menuOpen ? " is-open" : ""}`} aria-label="Main navigation">
            {navigation.map(([label, target]) => (
              <a key={target} href={`#${target}`} onClick={closeMenu}>{label}</a>
            ))}
            <button className="landing-mobile-signin" onClick={() => { closeMenu(); navigate("/login"); }}>Sign in</button>
            <button className="landing-mobile-launch" onClick={() => { closeMenu(); navigate("/dashboard"); }}>Launch Platform <ArrowRight size={15} /></button>
          </nav>
          <div className="landing-nav-actions">
            <button className="landing-signin" onClick={() => navigate("/login")}>Sign in</button>
            <button className="landing-launch" onClick={() => navigate("/dashboard")}>Launch Platform <ArrowRight size={15} /></button>
            <button
              className="landing-menu-toggle"
              type="button"
              aria-controls="landing-navigation"
              aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(open => !open)}
            >
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        <div className="landing-grid-rule" />
      </header>

      <section className="landing-hero landing-container">
        <div className="landing-hero-copy">
          <p className="landing-eyebrow"><span /> DIGITAL FORENSICS / EVIDENCE INTELLIGENCE</p>
          <h1>Find the Evidence<br />That Looks <em>the Same.</em></h1>
          <p className="landing-lede">Identify identical and visually similar digital evidence with cryptographic hashing, perceptual analysis and structured forensic comparison.</p>
          <div className="landing-hero-actions">
            <button className="landing-button landing-button-dark" onClick={() => navigate("/dashboard")}>Explore the Platform <ArrowRight size={16} /></button>
            <a className="landing-text-link" href="#how-it-works">How It Works <ArrowDownRight size={16} /></a>
          </div>
          <p className="landing-hero-note"><ShieldCheck size={15} /> Built for transparent, investigator-led review.</p>
        </div>
        <div className="landing-hero-visual">
          <ComparisonDemo compact />
          <span className="landing-vertical-note">SHA-256 · pHash · REVIEW</span>
        </div>
      </section>

      <div className="landing-principles">
        <div className="landing-container landing-principles-inner">
          <span>CONTENT IDENTITY</span><i />
          <span>VISUAL CANDIDATE MATCHING</span><i />
          <span>INVESTIGATOR REVIEW</span><i />
          <span>AUDITABLE ACTIONS</span>
        </div>
      </div>

      <section className="landing-section landing-container" id="how-it-works">
        <header className="landing-section-heading">
          <p className="landing-eyebrow"><span /> A CLEARER REVIEW PROCESS</p>
          <h2>From intake<br />to informed review.</h2>
          <p>Move from a collection of files to a structured view of exact and potential visual matches.</p>
        </header>
        <div className="landing-steps">
          {[
            [FileSearch, "01", "Upload Evidence", "Add evidence files to the workspace. PIXELTRACE records SHA-256 hashes and preserves the uploaded payload unchanged."],
            [ScanSearch, "02", "Analyze & Compare", "Compare file contents with SHA-256 and supported images with pHash. Non-image formats receive exact-match analysis only."],
            [Check, "03", "Review Findings", "Inspect pairwise results, compare evidence side by side and record investigator decisions with supporting notes."],
          ].map(([Icon, number, title, description]) => (
            <article className="landing-step" key={number}>
              <span className="landing-step-number">{number}</span>
              <Icon size={20} strokeWidth={1.6} />
              <h3>{title}</h3>
              <p>{description}</p>
              <span className="landing-step-rule" />
            </article>
          ))}
        </div>
      </section>

      <section className="landing-showcase" id="evidence-analysis">
        <div className="landing-container landing-showcase-grid">
          <div className="landing-showcase-copy">
            <p className="landing-eyebrow"><span /> EVIDENCE ANALYSIS</p>
            <h2>Evidence comparison,<br />made clear.</h2>
            <p>See the technical indicators behind each detected pair without confusing similarity with source or authenticity.</p>
            <div className="landing-showcase-list">
              <span><Check size={15} /> SHA-256 content identity</span>
              <span><Check size={15} /> Perceptual hash and Hamming distance</span>
              <span><Check size={15} /> Resolution, format and available metadata</span>
              <span><Check size={15} /> Recorded investigator conclusion</span>
            </div>
            <a className="landing-text-link" href="#capabilities">Explore capabilities <ArrowRight size={15} /></a>
          </div>
          <ComparisonDemo />
        </div>
      </section>

      <section className="landing-section landing-container" id="capabilities">
        <header className="landing-section-heading landing-capabilities-heading">
          <p className="landing-eyebrow"><span /> PLATFORM CAPABILITIES</p>
          <h2>Purpose-built for<br />evidence review.</h2>
          <p>Focused tools for finding and examining duplicate candidates, with clear limits on what each signal can establish.</p>
        </header>
        <div className="landing-capability-list">
          {capabilities.map(([title, description], index) => (
            <article key={title}>
              <span className="landing-capability-index">{String(index + 1).padStart(2, "0")}</span>
              <div><h3>{title}</h3><p>{description}</p></div>
              <ChevronRight size={16} />
            </article>
          ))}
        </div>
      </section>

      <section className="landing-tech">
        <div className="landing-container">
          <header className="landing-tech-heading">
            <p className="landing-eyebrow"><span /> TWO DISTINCT SIGNALS</p>
            <h2>Different questions.<br />Different evidence.</h2>
            <p>Cryptographic identity and visual resemblance serve different purposes. PIXELTRACE keeps their findings distinct.</p>
          </header>
          <div className="landing-tech-grid">
            <article className="landing-tech-item">
              <span className="landing-tech-icon"><Hash size={20} /></span>
              <span className="landing-mono-label">01 / CONTENT IDENTITY</span>
              <h3>SHA-256 hashing</h3>
              <p>When two SHA-256 hashes match, the files have identical contents. A filename change does not change the hash.</p>
              <div className="landing-hash-visual"><code>7f83b165…</code><span><Check size={13} /> MATCH</span><code>7f83b165…</code></div>
            </article>
            <article className="landing-tech-item">
              <span className="landing-tech-icon"><Image size={20} /></span>
              <span className="landing-mono-label">02 / VISUAL RESEMBLANCE</span>
              <h3>Perceptual hashing</h3>
              <p>For supported images, pHash can surface visually similar candidates despite some resizing or recompression.</p>
              <div className="landing-phash-visual"><span>pHash A</span><div className="landing-hash-bits">1010 1100<br />0110 1011<br />1100 0101<br />0011 1010</div><ArrowRight size={16} /><span>Hamming distance<br /><strong>requires review</strong></span></div>
            </article>
          </div>
          <p className="landing-caution"><LockKeyhole size={15} /> Perceptual similarity is a review signal—not proof of authenticity, authorship, or image origin.</p>
        </div>
      </section>

      <section className="landing-section landing-container landing-integrity" id="for-investigators">
        <div className="landing-integrity-mark"><ShieldCheck size={26} strokeWidth={1.4} /></div>
        <div className="landing-integrity-copy">
          <p className="landing-eyebrow"><span /> FOR INVESTIGATORS</p>
          <h2>Evidence stays yours.<br />Findings stay explainable.</h2>
          <p>PIXELTRACE supports careful review without silently altering source files or turning similarity into a claim of authenticity.</p>
        </div>
        <div className="landing-integrity-points">
          <div><LockKeyhole size={16} /><span><strong>Original payload preservation</strong><small>Files remain unchanged unless an administrator explicitly confirms deletion.</small></span></div>
          <div><Fingerprint size={16} /><span><strong>Retained integrity records</strong><small>SHA-256, analysis history and review events are stored separately from visible activity.</small></span></div>
          <div><Clock3 size={16} /><span><strong>Transparent limitations</strong><small>Missing metadata and uncertainty are surfaced rather than filled with assumed conclusions.</small></span></div>
        </div>
      </section>

      <section className="landing-final-cta">
        <div className="landing-container landing-final-cta-inner">
          <div><p className="landing-eyebrow"><span /> PIXELTRACE / EVIDENCE REVIEW</p><h2>Bring clarity to<br />digital evidence.</h2><p>Identify duplicate evidence, investigate visual similarities and make evidence review more structured.</p></div>
          <button className="landing-button landing-button-light" onClick={() => navigate("/dashboard")}>Launch PixelTrace <ArrowRight size={16} /></button>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-container landing-footer-main">
          <Link to="/" className="landing-brand" aria-label="PixelTrace home">
            <span className="landing-brand-mark"><Fingerprint size={20} strokeWidth={1.7} /></span>
            <span className="landing-brand-name">PIXELTRACE<span>FORENSIC EVIDENCE REVIEW</span></span>
          </Link>
          <nav aria-label="Footer navigation">
            <a href="#how-it-works">How It Works</a>
            <a href="#capabilities">Capabilities</a>
            <a href="#evidence-analysis">Evidence Analysis</a>
            <a href="#for-investigators">For Investigators</a>
            <button onClick={() => navigate("/login")}>Sign In</button>
            <button onClick={() => navigate("/dashboard")}>Launch Platform</button>
          </nav>
        </div>
        <div className="landing-container landing-footer-bottom">
          <span>© {new Date().getFullYear()} PIXELTRACE</span>
          <span>Similarity supports review. It does not establish authenticity.</span>
          <a href="#top">Back to top ↑</a>
        </div>
      </footer>
    </main>
  );
}
