from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.analysis import router as analysis_router
from app.api.routes.auth import router as auth_router
from app.api.routes.dashboard import router as dashboard_router
from app.api.routes.files import router as files_router
from app.api.routes.history import router as history_router
from app.api.routes.reports import router as reports_router
from app.api.routes.provenance import router as provenance_router
from app.core.config import settings
from app.core.security import require_authenticated
from app.database.db import Base, SessionLocal, engine
from app.database.migrations import (
    migrate_analysis_session_total_images,
    migrate_evidence_storage_state,
    migrate_similarity_review_fields,
)
from app.models import models
from app.services.evidence_lifecycle import (
    backfill_analysis_history,
    backfill_evidence_lifecycle,
    synchronize_evidence_storage,
)
from app.services.history import backfill_missing_history_entries


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.upload_path.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    migrate_analysis_session_total_images(engine)
    migrate_evidence_storage_state(engine)
    migrate_similarity_review_fields(engine)
    with SessionLocal() as db:
        synchronize_evidence_storage(db)
        backfill_evidence_lifecycle(db)
        backfill_analysis_history(db)
        backfill_missing_history_entries(db)
    yield


app = FastAPI(
    title="PIXELTRACE API",
    description="Forensic image duplicate and near-duplicate analysis",
    version="1.0.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in settings.cors_origins.split(",")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)
app.include_router(files_router, dependencies=[Depends(require_authenticated)])
app.include_router(analysis_router, dependencies=[Depends(require_authenticated)])
app.include_router(reports_router, dependencies=[Depends(require_authenticated)])
app.include_router(dashboard_router, dependencies=[Depends(require_authenticated)])
app.include_router(history_router, dependencies=[Depends(require_authenticated)])
app.include_router(provenance_router, dependencies=[Depends(require_authenticated)])


@app.get("/api/health")
def health():
    return {"status": "ok", "app": settings.app_name, "audit_note": "Application logs are not a standalone chain-of-custody system"}
