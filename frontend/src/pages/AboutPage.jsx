import AppLayout from "../layouts/AppLayout";
import PageTitle from "../components/PageTitle";

export default function AboutPage() {
  return (
    <AppLayout>
      <PageTitle
        eyebrow="REFERENCE / FORENSIC METHOD"
        title="Method & Limitations"
        description="Understand what PIXELTRACE compares, what it preserves, and what its similarity findings cannot establish."
      />
      <section className="about-grid">
        <article className="panel"><h3>Purpose</h3><p>PIXELTRACE helps investigators locate exact and visually related image evidence. It is a review aid, not an attribution or authenticity determination tool.</p></article>
        <article className="panel"><h3>Methodology</h3><p>SHA-256 identifies exact file contents. A perceptual hash compares visual structure; Hamming distance and a configurable threshold identify potential near duplicates.</p></article>
        <article className="panel"><h3>Important limitations</h3><p>Similarity is a comparison score, not a probability of common origin. Metadata can be incomplete or altered. Pairwise matches do not prove transitive relationships. PIXELTRACE does not automatically identify an original image or verify external source records. Provenance findings are investigator-entered and require documented support. Audit logs do not constitute a legally verified chain of custody.</p></article>
      </section>
    </AppLayout>
  );
}
