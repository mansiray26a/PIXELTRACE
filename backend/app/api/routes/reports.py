from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.security import Actor, require_admin, require_authenticated
from app.database.db import get_db
from app.models.models import AnalysisSession, AuditLog, GeneratedReport, SimilarityResult
from app.services.report_generator import build_analysis_report
from app.utils.timezone import as_utc

router = APIRouter(prefix="/api/reports", tags=["Reports"])


class GenerateReportRequest(BaseModel):
    analysis_id: int | None = Field(default=None, gt=0)
    title: str | None = Field(default=None, max_length=255)


class DeleteReportRequest(BaseModel):
    confirm_deletion: bool = False


class DeleteSelectedReportsRequest(BaseModel):
    report_ids: list[int] = Field(min_length=1, max_length=500)
    confirm_deletion: bool = False


class DeleteAllReportsRequest(BaseModel):
    confirm_deletion: bool = False
    search: str = Field(default="", max_length=255)


def _serialize_report(report: GeneratedReport, available_analysis_ids: set[int]) -> dict:
    return {
        "id": report.id,
        "analysis_id": report.analysis_id,
        "title": report.title,
        "algorithm": report.algorithm,
        "total_evidence_files": report.total_evidence_files,
        "exact_duplicate_count": report.exact_duplicate_count,
        "near_duplicate_count": report.near_duplicate_count,
        "generated_by": report.generated_by,
        "created_at": as_utc(report.created_at),
        "analysis_available": report.analysis_id is not None and report.analysis_id in available_analysis_ids,
    }


@router.get("")
def list_reports(
    search: str = Query(default="", max_length=255),
    db: Session = Depends(get_db),
):
    all_total = db.query(GeneratedReport).count()
    query = db.query(GeneratedReport)
    normalized_search = search.strip()
    if normalized_search:
        term = f"%{normalized_search}%"
        query = query.filter(or_(
            GeneratedReport.title.ilike(term),
            GeneratedReport.algorithm.ilike(term),
            GeneratedReport.generated_by.ilike(term),
        ))
    reports = query.order_by(GeneratedReport.created_at.desc(), GeneratedReport.id.desc()).all()
    analysis_ids = [r.analysis_id for r in reports if r.analysis_id is not None]
    available_analysis_ids = {
        row_id
        for (row_id,) in db.query(AnalysisSession.id)
        .filter(AnalysisSession.id.in_(analysis_ids))
        .all()
    } if analysis_ids else set()
    return {
        "total": len(reports),
        "all_total": all_total,
        "items": [_serialize_report(report, available_analysis_ids) for report in reports],
    }


@router.post("/generate", status_code=201)
def generate_report(
    payload: GenerateReportRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_authenticated),
):
    if payload.analysis_id is not None:
        session = db.get(AnalysisSession, payload.analysis_id)
        if not session:
            raise HTTPException(404, "Analysis session not found")
    else:
        session = (
            db.query(AnalysisSession)
            .filter(AnalysisSession.status == "completed")
            .order_by(AnalysisSession.created_at.desc(), AnalysisSession.id.desc())
            .first()
        )
        if not session:
            raise HTTPException(404, "No completed analysis session is available. Run an analysis first.")

    title = (payload.title or "").strip() or f"Forensic Analysis Report — Analysis #{session.id}"
    report = GeneratedReport(
        analysis_id=session.id,
        title=title,
        algorithm=session.algorithm,
        total_evidence_files=session.total_images,
        exact_duplicate_count=session.exact_duplicate_count,
        near_duplicate_count=session.near_duplicate_count,
        generated_by=actor.username,
    )
    db.add(report)
    db.flush()
    db.add(AuditLog(
        action="report_generated",
        details=(
            f"Report #{report.id} generated for analysis {session.id} by {actor.username}"
        ),
    ))
    db.commit()
    db.refresh(report)
    return _serialize_report(report, {session.id})


@router.get("/saved/{report_id}/download")
def download_saved_report(report_id: int, db: Session = Depends(get_db)):
    report = db.get(GeneratedReport, report_id)
    if not report:
        raise HTTPException(404, "Report not found")
    if report.analysis_id is None:
        raise HTTPException(409, "Source analysis session was deleted; PDF regeneration is unavailable.")
    session = db.get(AnalysisSession, report.analysis_id)
    if not session:
        raise HTTPException(409, "Source analysis session was deleted; PDF regeneration is unavailable.")
    results = db.query(SimilarityResult).filter(
        SimilarityResult.analysis_id == session.id,
    ).order_by(SimilarityResult.id).all()
    pdf_buffer = build_analysis_report(session, results, db)
    db.add(AuditLog(
        action="report_downloaded",
        details=f"PDF report #{report.id} downloaded for analysis {session.id}",
    ))
    db.commit()
    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=pixeltrace-report-{report.id}.pdf"},
    )


@router.delete("/selected")
def delete_selected_reports(
    payload: DeleteSelectedReportsRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit report-deletion confirmation is required")
    unique_ids = set(payload.report_ids)
    if len(unique_ids) != len(payload.report_ids):
        raise HTTPException(400, "report_ids cannot contain duplicates")
    reports = db.query(GeneratedReport).filter(GeneratedReport.id.in_(unique_ids)).all()
    if len(reports) != len(unique_ids):
        raise HTTPException(404, "One or more selected reports were not found")
    for report in reports:
        db.delete(report)
    db.add(AuditLog(
        action="reports_deleted",
        details=(
            f"Deleted reports {sorted(unique_ids)}; analysis sessions and evidence were preserved; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {"deleted": len(reports), "evidence_files_deleted": 0, "analysis_sessions_deleted": 0}


@router.delete("")
def delete_all_reports(
    payload: DeleteAllReportsRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit report-deletion confirmation is required")
    query = db.query(GeneratedReport)
    normalized_search = payload.search.strip()
    if normalized_search:
        term = f"%{normalized_search}%"
        query = query.filter(or_(
            GeneratedReport.title.ilike(term),
            GeneratedReport.algorithm.ilike(term),
            GeneratedReport.generated_by.ilike(term),
        ))
    reports = query.all()
    count = len(reports)
    for report in reports:
        db.delete(report)
    scope = f" matching {normalized_search!r}" if normalized_search else ""
    db.add(AuditLog(
        action="reports_filtered_deleted" if normalized_search else "all_reports_deleted",
        details=(
            f"Deleted {count} report(s){scope}; analysis sessions and evidence were preserved; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {"deleted": count, "evidence_files_deleted": 0, "analysis_sessions_deleted": 0}


@router.delete("/{report_id}")
def delete_single_report(
    report_id: int,
    payload: DeleteReportRequest,
    db: Session = Depends(get_db),
    actor: Actor = Depends(require_admin),
):
    if not payload.confirm_deletion:
        raise HTTPException(400, "Explicit report-deletion confirmation is required")
    report = db.get(GeneratedReport, report_id)
    if not report:
        raise HTTPException(404, "Report not found")
    db.delete(report)
    db.add(AuditLog(
        action="report_deleted",
        details=(
            f"Deleted report #{report_id}; analysis sessions and evidence were preserved; "
            f"administrator={actor.username}"
        ),
    ))
    db.commit()
    return {"deleted": 1, "evidence_files_deleted": 0, "analysis_sessions_deleted": 0}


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
