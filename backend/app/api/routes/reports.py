from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models.models import AnalysisSession, AuditLog, SimilarityResult
from app.services.report_generator import build_analysis_report

router = APIRouter(prefix="/api/reports", tags=["Reports"])


@router.get("/{analysis_id}")
def download_report(analysis_id: int, db: Session = Depends(get_db)):
    session = db.get(AnalysisSession, analysis_id)
    if not session:
        raise HTTPException(404, "Analysis session not found")
    results = db.query(SimilarityResult).filter(
        SimilarityResult.analysis_id == analysis_id,
    ).order_by(SimilarityResult.id).all()
    report = build_analysis_report(session, results, db)
    db.add(AuditLog(action="report_generated", details=f"PDF report generated for analysis {analysis_id}"))
    db.commit()
    return StreamingResponse(
        report,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=pixeltrace-analysis-{analysis_id}.pdf"},
    )
