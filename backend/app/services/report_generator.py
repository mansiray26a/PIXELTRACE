from io import BytesIO

from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen import canvas
from sqlalchemy.orm import Session

from app.models.models import AnalysisSession, EvidenceFile, SimilarityResult
from app.utils.timezone import format_display_timestamp


def build_analysis_report(
    session: AnalysisSession,
    results: list[SimilarityResult],
    db: Session,
) -> BytesIO:
    output = BytesIO()
    pdf = canvas.Canvas(output, pagesize=letter)
    page_width, page_height = letter
    y = page_height - 48
    pdf.setTitle(f"PIXELTRACE Analysis Report {session.id}")

    def write(text: str, *, bold: bool = False, font_size: int = 9, gap: int = 14) -> None:
        nonlocal y
        font = "Helvetica-Bold" if bold else "Helvetica"
        pdf.setFont(font, font_size)
        lines = simpleSplit(text, font, font_size, page_width - 96)
        for line in lines:
            if y < 48:
                pdf.showPage()
                y = page_height - 48
                pdf.setFont(font, font_size)
            pdf.drawString(48, y, line)
            y -= gap

    write("PIXELTRACE - Analysis Report", bold=True, font_size=17, gap=26)
    write(f"Analysis ID: {session.id}")
    write(f"Created (Asia/Kolkata): {format_display_timestamp(session.created_at)}")
    write(f"Completed (Asia/Kolkata): {format_display_timestamp(session.completed_at)}")
    write(f"Algorithm: {session.algorithm}")
    write(f"pHash size: {session.hash_size} x {session.hash_size}")
    write(f"Near-duplicate threshold: Hamming distance <= {session.near_duplicate_threshold}")
    write(f"Exact duplicate pairs: {session.exact_duplicate_count}")
    write(f"Potential near-duplicate pairs: {session.near_duplicate_count}")
    write(
        "Similarity values are comparison scores, not probabilities or proof of common origin. "
        "Application audit logs are not a legally verified chain-of-custody system.",
        gap=20,
    )
    write("Pairwise results", bold=True, font_size=12, gap=20)

    if not results:
        write("No exact or potential near-duplicate pairs were detected.")
    for result in results:
        first = db.get(EvidenceFile, result.evidence_a_id)
        second = db.get(EvidenceFile, result.evidence_b_id)
        write(result.classification.replace("_", " ").title(), bold=True, gap=16)
        if first:
            write(f"Evidence A: {first.original_name} | SHA-256: {first.sha256} | pHash: {first.hash_record.phash if first.hash_record else 'Unavailable'}")
        if second:
            write(f"Evidence B: {second.original_name} | SHA-256: {second.sha256} | pHash: {second.hash_record.phash if second.hash_record else 'Unavailable'}")
        write(f"Hamming distance: {result.hamming_distance if result.hamming_distance is not None else 'N/A'}")
        write(f"Similarity score: {result.similarity_percent if result.similarity_percent is not None else 'N/A'}%")
        y -= 8

    pdf.save()
    output.seek(0)
    return output
