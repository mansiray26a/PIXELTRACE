from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.security import registration_rate_limiter
from app.database.db import Base, get_db
from app.main import app
from app.models.models import AuditLog, EvidenceFile, GeneratedReport


def _img(text: str | None = None, color=(180, 30, 70)) -> bytes:
    image = Image.new("RGB", (64, 64), color)
    pnginfo = PngImagePlugin.PngInfo()
    if text:
        pnginfo.add_text("note", text)
    out = BytesIO()
    image.save(out, format="PNG", pnginfo=pnginfo)
    return out.getvalue()


@pytest.fixture
def client(tmp_path, monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    testing_sessions = sessionmaker(autoflush=False, autocommit=False, bind=engine)
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "auth_admin_username", "test-admin")
    monkeypatch.setattr(settings, "auth_admin_password", "test-admin-password-123")
    monkeypatch.setattr(settings, "auth_analyst_username", "test-analyst")
    monkeypatch.setattr(settings, "auth_analyst_password", "test-analyst-password-123")
    monkeypatch.setattr(settings, "auth_signing_key", "test-only-signing-key-with-at-least-32-characters")
    monkeypatch.setattr("app.main.engine", engine)
    monkeypatch.setattr("app.main.SessionLocal", testing_sessions)
    registration_rate_limiter.clear("testclient")
    Base.metadata.create_all(bind=engine)

    def override_get_db():
        db = testing_sessions()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        login = test_client.post(
            "/api/auth/login",
            json={"username": "test-admin", "password": "test-admin-password-123"},
        )
        assert login.status_code == 200
        test_client.headers["Authorization"] = f"Bearer {login.json()['access_token']}"
        yield test_client, testing_sessions
    app.dependency_overrides.clear()
    engine.dispose()


def test_single_and_filtered_evidence_deletion(client):
    http, _ = client
    upload = http.post(
        "/api/files/upload",
        files=[
            ("files", ("alpha.png", _img(color=(10, 20, 30)), "image/png")),
            ("files", ("alpha-copy.png", _img(color=(10, 20, 30)), "image/png")),
            ("files", ("beta.txt", b"opaque evidence payload", "text/plain")),
        ],
    )
    assert upload.status_code == 200
    files = {item["original_name"]: item["id"] for item in upload.json()["files"]}

    # Unconfirmed single delete fails
    assert http.request(
        "DELETE",
        f"/api/files/permanent/{files['alpha.png']}",
        json={"confirm_permanent_deletion": False},
    ).status_code == 400

    # Single delete succeeds
    deleted_one = http.request(
        "DELETE",
        f"/api/files/permanent/{files['alpha.png']}",
        json={"confirm_permanent_deletion": True},
    )
    assert deleted_one.status_code == 200
    assert deleted_one.json()["deleted"] == 1
    assert len(http.get("/api/files").json()) == 2

    # Missing ID returns 404
    assert http.request(
        "DELETE",
        "/api/files/permanent/999999",
        json={"confirm_permanent_deletion": True},
    ).status_code == 404

    # Filtered delete all only removes matching records
    filtered_delete = http.request(
        "DELETE",
        "/api/files/permanent/all",
        json={"confirm_permanent_deletion": True, "file_class": "opaque"},
    )
    assert filtered_delete.status_code == 200
    assert filtered_delete.json()["deleted"] == 1
    remaining = http.get("/api/files").json()
    assert [item["original_name"] for item in remaining] == ["alpha-copy.png"]


def test_single_result_cluster_delete_and_bulk_review_preserve_evidence(client):
    http, session_factory = client
    upload = http.post(
        "/api/files/upload",
        files=[
            ("files", ("a.png", _img(), "image/png")),
            ("files", ("b.png", _img(), "image/png")),
            ("files", ("c.png", _img("variant metadata"), "image/png")),
        ],
    )
    assert upload.status_code == 200
    evidence_ids = [item["id"] for item in upload.json()["files"]]

    analysis = http.post("/api/analysis/run", json={}).json()
    analysis_id = analysis["id"]
    results = analysis["results"]
    assert len(results) >= 2
    assert len(analysis["clusters"]) >= 1

    # Bulk review validation: duplicate IDs rejected
    dup_review = http.patch(
        f"/api/analysis/{analysis_id}/results/review/bulk",
        json={
            "result_ids": [results[0]["id"], results[0]["id"]],
            "decision": "confirmed_duplicate",
            "notes": "Batch confirmed for testing.",
        },
    )
    assert dup_review.status_code == 400

    # Bulk review succeeds
    bulk_review = http.patch(
        f"/api/analysis/{analysis_id}/results/review/bulk",
        json={
            "result_ids": [results[0]["id"]],
            "decision": "confirmed_duplicate",
            "notes": "Confirmed matching SHA-256 bytes.",
        },
    )
    assert bulk_review.status_code == 200
    assert bulk_review.json()["updated"] == 1

    # Single finding delete
    single_del = http.request(
        "DELETE",
        f"/api/analysis/{analysis_id}/results/{results[0]['id']}",
        json={"confirm_deletion": True},
    )
    assert single_del.status_code == 200
    assert single_del.json()["deleted_results"] == 1
    assert single_del.json()["evidence_files_deleted"] == 0

    # Re-run analysis to have clusters to delete
    second = http.post("/api/analysis/run", json={}).json()
    assert len(second["clusters"]) >= 1

    # Delete selected cluster
    del_cluster = http.request(
        "DELETE",
        f"/api/analysis/{second['id']}/clusters/selected",
        json={"clusters": [second["clusters"][0]], "confirm_deletion": True},
    )
    assert del_cluster.status_code == 200
    assert del_cluster.json()["evidence_files_deleted"] == 0
    assert http.get(f"/api/analysis/{second['id']}").json()["clusters"] == []

    # Delete all clusters on third run
    third = http.post("/api/analysis/run", json={}).json()
    del_all_clusters = http.request(
        "DELETE",
        f"/api/analysis/{third['id']}/clusters",
        json={"confirm_deletion": True},
    )
    assert del_all_clusters.status_code == 200
    assert del_all_clusters.json()["evidence_files_deleted"] == 0
    assert http.get(f"/api/analysis/{third['id']}").json()["clusters"] == []

    # Verify original evidence is completely untouched
    remaining_ids = {item["id"] for item in http.get("/api/files").json()}
    assert remaining_ids == set(evidence_ids)
    with session_factory() as db:
        assert db.query(EvidenceFile).filter(EvidenceFile.storage_status == "active").count() == 3
        actions = {row.action for row in db.query(AuditLog).all()}
        assert "analysis_clusters_deleted" in actions
        assert "all_analysis_clusters_deleted" in actions
        assert "duplicate_bulk_review_completed" in actions


def test_single_history_entry_delete_preserves_evidence(client):
    http, _ = client
    http.post(
        "/api/files/upload",
        files=[
            ("files", ("h1.png", _img(color=(10, 10, 10)), "image/png")),
            ("files", ("h2.png", _img(color=(20, 20, 20)), "image/png")),
        ],
    )
    history = http.get("/api/history").json()["items"]
    assert len(history) == 2

    assert http.request(
        "DELETE",
        f"/api/history/{history[0]['entry_id']}",
        json={"confirm_deletion": False},
    ).status_code == 400

    res = http.request(
        "DELETE",
        f"/api/history/{history[0]['entry_id']}",
        json={"confirm_deletion": True},
    )
    assert res.status_code == 200
    assert res.json() == {"deleted": 1, "evidence_files_deleted": 0}
    assert http.get("/api/history").json()["total"] == 1
    assert len(http.get("/api/files").json()) == 2


def test_reports_crud_download_and_unauthorized_protection(client):
    http, session_factory = client
    http.post(
        "/api/files/upload",
        files=[
            ("files", ("r1.png", _img(), "image/png")),
            ("files", ("r2.png", _img(), "image/png")),
        ],
    )
    analysis = http.post("/api/analysis/run", json={}).json()

    r1 = http.post("/api/reports/generate", json={"analysis_id": analysis["id"], "title": "Alpha Report"})
    r2 = http.post("/api/reports/generate", json={"analysis_id": analysis["id"], "title": "Beta Report"})
    r3 = http.post("/api/reports/generate", json={"analysis_id": analysis["id"], "title": "Gamma Report"})
    assert r1.status_code == r2.status_code == r3.status_code == 201

    listing = http.get("/api/reports").json()
    assert listing["all_total"] == 3
    assert http.get("/api/reports", params={"search": "Beta"}).json()["total"] == 1

    # Authenticated saved report PDF download works
    pdf = http.get(f"/api/reports/saved/{r1.json()['id']}/download")
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF")

    # Analyst cannot delete reports
    admin_header = http.headers.pop("Authorization")
    analyst = http.post(
        "/api/auth/login",
        json={"username": "test-analyst", "password": "test-analyst-password-123"},
    ).json()
    http.headers["Authorization"] = f"Bearer {analyst['access_token']}"
    assert http.request(
        "DELETE",
        f"/api/reports/{r1.json()['id']}",
        json={"confirm_deletion": True},
    ).status_code == 403
    http.headers["Authorization"] = admin_header

    # Single delete
    assert http.request(
        "DELETE",
        f"/api/reports/{r1.json()['id']}",
        json={"confirm_deletion": True},
    ).status_code == 200
    assert http.get("/api/reports").json()["all_total"] == 2

    # Filtered delete all
    assert http.request(
        "DELETE",
        "/api/reports",
        json={"confirm_deletion": True, "search": "Beta"},
    ).status_code == 200
    assert http.get("/api/reports").json()["all_total"] == 1

    # Selected delete
    assert http.request(
        "DELETE",
        "/api/reports/selected",
        json={"report_ids": [r3.json()["id"]], "confirm_deletion": True},
    ).status_code == 200
    assert http.get("/api/reports").json()["all_total"] == 0

    # Analysis & evidence preserved after deleting all reports
    assert len(http.get("/api/analysis").json()) == 1
    assert len(http.get("/api/files").json()) == 2
    with session_factory() as db:
        assert db.query(GeneratedReport).count() == 0

    # Regenerate report, then delete source analysis session — report metadata survives safely
    r4 = http.post("/api/reports/generate", json={"analysis_id": analysis["id"], "title": "Preserved Report"}).json()
    assert http.request(
        "DELETE",
        f"/api/analysis/{analysis['id']}",
        json={"confirm_deletion": True},
    ).status_code == 200
    after_session_del = http.get("/api/reports").json()["items"][0]
    assert after_session_del["id"] == r4["id"]
    assert after_session_del["analysis_available"] is False
    assert http.get(f"/api/reports/saved/{r4['id']}/download").status_code == 409


def test_consolidated_analytics_returns_live_database_metrics(client):
    http, _ = client
    http.post(
        "/api/files/upload",
        files=[
            ("files", ("x1.png", _img(color=(100, 10, 10)), "image/png")),
            ("files", ("x2.png", _img(color=(100, 10, 10)), "image/png")),
            ("files", ("x3.png", _img(color=(10, 100, 200)), "image/png")),
        ],
    )
    analysis = http.post("/api/analysis/run", json={}).json()
    exact = next(r for r in analysis["results"] if r["classification"] == "exact_duplicate")
    http.patch(
        f"/api/analysis/{analysis['id']}/results/{exact['id']}/review",
        json={"decision": "confirmed_duplicate", "notes": "Confirmed identical file."},
    )
    http.post("/api/reports/generate", json={"analysis_id": analysis["id"]})

    analytics = http.get("/api/dashboard/analytics")
    assert analytics.status_code == 200
    data = analytics.json()
    assert data["evidence_statistics"]["total_evidence"] == 3
    assert data["evidence_statistics"]["unique_evidence"] == 2
    assert data["evidence_statistics"]["exact_duplicate_findings"] == 1
    assert data["investigation_metrics"]["confirmed_findings"] == 1
    assert data["investigation_metrics"]["total_reports"] == 1
    assert len(data["detection_distribution"]) == 4
    assert len(data["analysis_trends"]) == 1
    assert data["analysis_trends"][0]["analysis_id"] == analysis["id"]
