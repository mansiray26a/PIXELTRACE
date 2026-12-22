from io import BytesIO
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.main as main_module
from app.core.config import settings
from app.database.db import Base, get_db
from app.main import app
from app.models.models import (
    AnalysisEvidenceHistory,
    AnalysisHistoryRecord,
    AnalysisPairHistory,
    AuditActivityArchive,
    AuditAdministrationRecord,
    AuditLog,
    EvidenceFile,
    EvidenceLifecycleEvent,
    ImageHashRecord,
    UserAccount,
)
from app.core.passwords import hash_password, verify_password
from app.core.security import registration_rate_limiter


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
        yield test_client
    app.dependency_overrides.clear()
    engine.dispose()


def test_registration_activates_analyst_without_admin_credentials(client, monkeypatch):
    client.headers.pop("Authorization")
    monkeypatch.setattr(settings, "auth_admin_username", None)
    monkeypatch.setattr(settings, "auth_admin_password", None)
    monkeypatch.setattr(settings, "auth_analyst_username", None)
    monkeypatch.setattr(settings, "auth_analyst_password", None)
    registration = client.post(
        "/api/auth/register",
        json={"username": "New.User", "password": "abc123"},
    )
    assert registration.status_code == 201
    assert registration.json()["status"] == "active"
    assert "sign in" in registration.json()["message"].lower()

    with main_module.SessionLocal() as db:
        account = db.query(UserAccount).filter_by(username="new.user").one()
        assert account.status == "active"
        assert account.password_hash != "abc123"
        assert verify_password("abc123", account.password_hash)

    analyst_login = client.post(
        "/api/auth/login",
        json={"username": "NEW.USER", "password": "abc123"},
    )
    assert analyst_login.status_code == 200
    assert analyst_login.json()["user"]["role"] == "analyst"

    client.headers["Authorization"] = f"Bearer {analyst_login.json()['access_token']}"
    assert client.get("/api/files").status_code == 200
    assert client.get("/api/auth/registrations/pending").status_code == 403
    assert client.request(
        "DELETE", "/api/analysis", json={"confirm_deletion": True}
    ).status_code == 403

    with main_module.SessionLocal() as db:
        actions = {entry.action for entry in db.query(AuditLog).all()}
    assert "analyst_account_registered" in actions


def test_admin_can_approve_legacy_pending_account(client):
    with main_module.SessionLocal() as db:
        account = UserAccount(
            username="legacy.pending",
            password_hash=hash_password("pending-pass1"),
            status="pending",
        )
        db.add(account)
        db.commit()
        account_id = account.id

    pending_requests = client.get("/api/auth/registrations/pending")
    assert pending_requests.status_code == 200
    assert [item["username"] for item in pending_requests.json()["items"]] == ["legacy.pending"]

    approval = client.post(f"/api/auth/registrations/{account_id}/approve")
    assert approval.status_code == 200
    assert approval.json()["status"] == "active"
    assert approval.json()["role"] == "analyst"
    assert approval.json()["approved_by"] == "test-admin"
    assert approval.json()["approved_at"].endswith("+00:00")


def test_registration_validates_username_and_prevents_duplicates(client):
    invalid_password = client.post(
        "/api/auth/register",
        json={"username": "valid-name", "password": "short"},
    )
    assert invalid_password.status_code == 422

    invalid_username = client.post(
        "/api/auth/register",
        json={"username": "short", "password": "a-strong-password-123"},
    )
    assert invalid_username.status_code == 422

    first = client.post(
        "/api/auth/register",
        json={"username": "abc 12", "password": "abc123"},
    )
    assert first.status_code == 201
    duplicate = client.post(
        "/api/auth/register",
        json={"username": "ABC 12", "password": "another-strong-password"},
    )
    assert duplicate.status_code == 409


def test_registration_requires_signing_key_but_not_admin_credentials(client, monkeypatch):
    monkeypatch.setattr(settings, "auth_admin_username", None)
    monkeypatch.setattr(settings, "auth_admin_password", None)

    response = client.post(
        "/api/auth/register",
        json={"username": "new-analyst", "password": "abc123"},
    )

    assert response.status_code == 201

    monkeypatch.setattr(settings, "auth_signing_key", None)
    no_signing_key = client.post(
        "/api/auth/register",
        json={"username": "another-user", "password": "abc123"},
    )
    assert no_signing_key.status_code == 503
    assert "AUTH_SIGNING_KEY" in no_signing_key.json()["detail"]


def test_api_authentication_and_administrator_permissions(client):
    assert client.get("/api/health").status_code == 200

    authorization = client.headers.pop("Authorization")
    assert client.get("/api/files").status_code == 401
    assert client.get(
        "/api/files",
        headers={"Authorization": "Bearer a.a"},
    ).status_code == 401
    client.headers["Authorization"] = authorization

    analyst_login = client.post(
        "/api/auth/login",
        json={"username": "test-analyst", "password": "test-analyst-password-123"},
    )
    assert analyst_login.status_code == 200
    analyst_token = analyst_login.json()["access_token"]
    client.headers["Authorization"] = f"Bearer {analyst_token}"
    assert client.get("/api/files").status_code == 200
    assert client.request(
        "DELETE", "/api/analysis", json={"confirm_deletion": True}
    ).status_code == 403
    assert client.post("/api/dashboard/activity/archive-visible").status_code == 403
    assert client.get("/api/dashboard/audit").status_code == 403

    uploaded = client.post(
        "/api/files/upload",
        files=[("files", ("evidence.png", image_bytes(), "image/png"))],
    )
    assert uploaded.status_code == 200
    evidence_id = uploaded.json()["files"][0]["id"]
    deletion = client.request(
        "DELETE",
        "/api/files/permanent",
        json={"evidence_ids": [evidence_id], "confirm_permanent_deletion": True},
    )
    assert deletion.status_code == 403
    assert client.get(f"/api/files/{evidence_id}/image").status_code == 200

    client.headers["Authorization"] = authorization
    deletion = client.request(
        "DELETE",
        "/api/files/permanent",
        json={"evidence_ids": [evidence_id], "confirm_permanent_deletion": True},
    )
    assert deletion.status_code == 200
    activity = client.get("/api/dashboard").json()["activity"]
    deletion_event = next(item for item in activity if item["action"] == "evidence_permanently_deleted")
    assert "test-admin" in deletion_event["details"]
    audit_history = client.get("/api/dashboard/audit", params={"limit": 1})
    assert audit_history.status_code == 200
    assert audit_history.json()["total"] >= 1
    assert audit_history.json()["audit_records_deletable"] is False


def test_delete_all_evidence_requires_confirmation_and_preserves_forensic_records(client):
    upload = client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", image_bytes(), "image/png")),
            ("files", ("second.png", image_bytes("same visual"), "image/png")),
        ],
    )
    evidence_ids = [item["id"] for item in upload.json()["files"]]

    authorization = client.headers.pop("Authorization")
    unauthorized = client.request(
        "DELETE",
        "/api/files/permanent/all",
        json={"confirm_permanent_deletion": True},
    )
    assert unauthorized.status_code == 401
    client.headers["Authorization"] = authorization

    unconfirmed = client.request("DELETE", "/api/files/permanent/all", json={})
    assert unconfirmed.status_code == 400
    deleted = client.request(
        "DELETE",
        "/api/files/permanent/all",
        json={"confirm_permanent_deletion": True},
    )
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] == 2
    assert client.get("/api/files").json() == []

    inactive_records = client.get("/api/files", params={"include_inactive": True}).json()
    assert {item["id"] for item in inactive_records} == set(evidence_ids)
    assert all(item["storage_status"] == "deleted" and item["sha256"] for item in inactive_records)

    with main_module.SessionLocal() as db:
        assert db.query(EvidenceFile).count() == 2
        assert db.query(ImageHashRecord).count() == 2
        assert db.query(AuditLog).filter(
            AuditLog.action == "evidence_permanently_deleted"
        ).count() == 2


def image_bytes(metadata_text=None):
    image = Image.new("RGB", (96, 96))
    for y in range(96):
        for x in range(96):
            image.putpixel((x, y), (x * 2, y * 2, (x + y) % 256))
    output = BytesIO()
    pnginfo = PngImagePlugin.PngInfo()
    if metadata_text:
        pnginfo.add_text("comment", metadata_text)
    image.save(output, format="PNG", pnginfo=pnginfo)
    return output.getvalue()


def test_health_cors_multi_upload_analysis_and_report(client):
    plain = image_bytes()
    metadata_variant = image_bytes("same visual pixels")
    response = client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", plain, "image/png")),
            ("files", ("exact-copy.png", plain, "image/png")),
            ("files", ("near-copy.png", metadata_variant, "image/png")),
        ],
    )
    assert response.status_code == 200
    assert response.json()["uploaded"] == 3

    listing = client.get("/api/files")
    assert listing.status_code == 200
    assert len(listing.json()) == 3
    assert listing.json()[0]["phash"]
    assert listing.json()[0]["created_at"].endswith("+00:00")
    assert listing.json()[0]["encoding_json"]
    assert client.get(f"/api/files/{listing.json()[0]['id']}/image").status_code == 200
    files = listing.json()
    first_identical, second_identical = next(
        (first, second)
        for index, first in enumerate(files)
        for second in files[index + 1:]
        if first["sha256"] == second["sha256"]
    )
    identical_pair = client.get(
        f"/api/provenance/compare/{first_identical['id']}/{second_identical['id']}"
    ).json()
    assert identical_pair["conclusion"]["automated"]["classification"] == "exact_duplicate"
    assert identical_pair["conclusion"]["automated"]["candidate_original_evidence_id"] is None
    assert "byte identity" in identical_pair["conclusion"]["automated"]["confidence"]["explanation"]
    initial_history = client.get("/api/history")
    assert initial_history.status_code == 200
    assert initial_history.json()["total"] == 3
    assert initial_history.json()["items"][0]["sha256_status"] == "recorded"
    assert initial_history.json()["items"][0]["analysis_status"] == "not_analyzed"
    filtered_history = client.get("/api/history", params={"search": "first"})
    assert filtered_history.json()["total"] == 1
    assert filtered_history.json()["all_total"] == 3

    analysis = client.post("/api/analysis/run", json={"hash_size": 8, "near_duplicate_threshold": 10})
    assert analysis.status_code == 200
    result = analysis.json()
    assert result["exact_duplicate_count"] == 1
    assert result["near_duplicate_count"] >= 1
    assert result["created_at"].endswith("+00:00")
    assert result["completed_at"].endswith("+00:00")
    assert any(pair["hamming_distance"] == 0 for pair in result["results"])
    assert client.get(f"/api/analysis/{result['id']}").status_code == 200
    updated_history = client.get("/api/history").json()
    assert all(item["analysis_status"] == "completed" for item in updated_history["items"])
    assert any(item["similarity_results"] for item in updated_history["items"])

    dashboard = client.get("/api/dashboard")
    assert dashboard.json()["total_files"] == 3
    assert dashboard.json()["unique_images"] == 2
    assert dashboard.json()["exact_duplicate_count"] == 1
    assert dashboard.json()["activity"]

    report = client.get(f"/api/reports/{result['id']}")
    assert report.status_code == 200
    assert report.headers["content-type"] == "application/pdf"
    assert report.content.startswith(b"%PDF")

    selected_entry_id = updated_history["items"][0]["entry_id"]
    removed = client.request(
        "DELETE",
        "/api/history/selected",
        json={"entry_ids": [selected_entry_id], "confirm_deletion": True},
    )
    assert removed.status_code == 200
    assert removed.json() == {"deleted": 1, "evidence_files_deleted": 0}
    assert client.get("/api/history").json()["total"] == 2
    assert len(client.get("/api/files").json()) == 3
    assert client.get(f"/api/files/{listing.json()[0]['id']}/image").status_code == 200

    cleared = client.request(
        "DELETE",
        "/api/history",
        json={"confirm_deletion": True, "search": ""},
    )
    assert cleared.status_code == 200
    assert cleared.json() == {"deleted": 2, "evidence_files_deleted": 0}
    assert client.get("/api/history").json()["items"] == []
    assert len(client.get("/api/files").json()) == 3

    health = client.get("/api/health")
    assert health.status_code == 200
    assert client.options(
        "/api/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    ).headers["access-control-allow-origin"] == "http://localhost:5173"
    audit_actions = [event["action"] for event in client.get("/api/dashboard").json()["activity"]]
    assert "history_entries_deleted" in audit_actions
    assert "history_cleared" in audit_actions


def test_upload_rejects_non_image_and_rolls_back_partial_files(client):
    response = client.post(
        "/api/files/upload",
        files=[
            ("files", ("safe.png", image_bytes(), "image/png")),
            ("files", ("not-image.png", b"not an image", "image/png")),
        ],
    )
    assert response.status_code == 400
    assert client.get("/api/files").json() == []


def test_nonimage_evidence_uses_exact_hashing_only_and_downloads_as_attachment(client):
    payload = b"%PDF-1.7\nPIXELTRACE opaque evidence payload\n"
    response = client.post(
        "/api/files/upload",
        files=[
            ("files", ("record-one.pdf", payload, "text/plain")),
            ("files", ("renamed-copy.pdf", payload, "application/pdf")),
        ],
    )
    assert response.status_code == 200
    records = client.get("/api/files").json()
    assert len(records) == 2
    assert all(record["format"] is None and record["phash"] is None for record in records)
    assert all(record["mime_type"] == "application/octet-stream" for record in records)

    analysis = client.post(
        "/api/analysis/run",
        json={"evidence_ids": [record["id"] for record in records]},
    )
    assert analysis.status_code == 200
    assert analysis.json()["total_evidence_files"] == 2
    assert analysis.json()["exact_duplicate_count"] == 1
    assert analysis.json()["near_duplicate_count"] == 0
    assert analysis.json()["results"][0]["hamming_distance"] is None
    assert analysis.json()["results"][0]["similarity_percent"] == 100

    evidence_id = records[0]["id"]
    assert client.get(f"/api/files/{evidence_id}/image").status_code == 415
    download = client.get(f"/api/files/{evidence_id}/download")
    assert download.status_code == 200
    assert download.content == payload
    assert download.headers["content-disposition"].startswith("attachment;")


def test_modified_stored_payload_is_flagged_before_analysis_and_not_served(client):
    uploaded = client.post(
        "/api/files/upload",
        files=[("files", ("evidence.png", image_bytes(), "image/png"))],
    )
    assert uploaded.status_code == 200
    evidence_id = uploaded.json()["files"][0]["id"]
    record = client.get(f"/api/files/{evidence_id}").json()
    original_sha256 = record["sha256"]
    (settings.upload_path / record["stored_name"]).write_bytes(b"tampered payload")

    analysis = client.post("/api/analysis/run", json={"evidence_ids": [evidence_id]})
    assert analysis.status_code == 409
    inactive = client.get("/api/files", params={"include_inactive": True}).json()
    record_after = next(item for item in inactive if item["id"] == evidence_id)
    assert record_after["storage_status"] == "inconsistent"
    assert record_after["sha256"] == original_sha256
    assert client.get(f"/api/files/{evidence_id}/image").status_code == 404


def test_investigator_duplicate_review_is_persisted_and_audited(client):
    payload = image_bytes()
    uploaded = client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", payload, "image/png")),
            ("files", ("copy.png", payload, "image/png")),
        ],
    )
    assert uploaded.status_code == 200
    analysis = client.post("/api/analysis/run", json={})
    result = analysis.json()["results"][0]

    analyst = client.post(
        "/api/auth/login",
        json={"username": "test-analyst", "password": "test-analyst-password-123"},
    ).json()
    client.headers["Authorization"] = f"Bearer {analyst['access_token']}"
    review = client.patch(
        f"/api/analysis/{analysis.json()['id']}/results/{result['id']}/review",
        json={"decision": "confirmed_duplicate", "notes": "Confirmed after side-by-side review."},
    )
    assert review.status_code == 200
    assert review.json()["reviewed_by"] == "test-analyst"
    assert review.json()["review_decision"] == "confirmed_duplicate"
    refreshed = client.get(f"/api/analysis/{analysis.json()['id']}").json()
    assert refreshed["results"][0]["review_notes"] == "Confirmed after side-by-side review."
    assert any(
        event["action"] == "duplicate_review_completed"
        and "test-analyst" in event["details"]
        for event in client.get("/api/dashboard").json()["activity"]
    )
    invalid_review = client.patch(
        f"/api/analysis/{analysis.json()['id']}/results/{result['id']}/review",
        json={"decision": "not_duplicate", "notes": "   "},
    )
    assert invalid_review.status_code == 422


def test_dashboard_activity_archives_preserve_original_audit_records(client):
    with main_module.SessionLocal() as db:
        db.add_all([
            AuditLog(action=f"test_activity_{index}", details="Original audit record")
            for index in range(3)
        ])
        db.commit()

    original_feed = client.get("/api/dashboard").json()["activity"]
    assert len(original_feed) == 3
    selected_id = original_feed[0]["id"]

    selected_archive = client.post(
        "/api/dashboard/activity/archive-selected",
        json={"audit_ids": [selected_id]},
    )
    assert selected_archive.status_code == 200
    assert selected_archive.json()["audit_records_preserved"] is True
    assert selected_archive.json()["archived"] == 1
    assert selected_id not in {
        item["id"] for item in client.get("/api/dashboard").json()["activity"]
    }

    clear_archive = client.post("/api/dashboard/activity/archive-visible", json={})
    assert clear_archive.status_code == 200
    assert clear_archive.json()["archived"] == 2
    assert client.get("/api/dashboard").json()["activity"] == []

    with main_module.SessionLocal() as db:
        assert db.query(AuditLog).count() == 3
        assert db.query(AuditActivityArchive).count() == 3
        admin_records = db.query(AuditAdministrationRecord).order_by(
            AuditAdministrationRecord.id
        ).all()
        assert [record.action for record in admin_records] == [
            "archive_selected_activity",
            "clear_visible_activity",
        ]
        assert [record.target_count for record in admin_records] == [1, 2]


def test_analysis_history_deletion_and_selected_evidence_preserve_evidence(client):
    upload = client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", image_bytes(), "image/png")),
            ("files", ("copy.png", image_bytes(), "image/png")),
        ],
    )
    assert upload.status_code == 200
    files_before = client.get("/api/files").json()
    file_ids = [item["id"] for item in files_before]
    original_hashes = {item["id"]: item["sha256"] for item in files_before}

    first = client.post("/api/analysis/run", json={"evidence_ids": file_ids})
    second = client.post("/api/analysis/run", json={"evidence_ids": file_ids[:1]})
    assert first.status_code == second.status_code == 200
    assert first.json()["total_images"] == 2
    assert second.json()["total_images"] == 1

    history = client.get("/api/analysis").json()
    assert [item["id"] for item in history] == [second.json()["id"], first.json()["id"]]
    assert history[1]["average_similarity_percent"] == 100.0

    unconfirmed_delete = client.request(
        "DELETE",
        "/api/analysis/selected",
        json={"analysis_ids": [first.json()["id"]]},
    )
    assert unconfirmed_delete.status_code == 400

    selected_delete = client.request(
        "DELETE",
        "/api/analysis/selected",
        json={"analysis_ids": [first.json()["id"]], "confirm_deletion": True},
    )
    assert selected_delete.status_code == 200
    assert selected_delete.json()["evidence_files_deleted"] == 0
    assert [item["id"] for item in client.get("/api/analysis").json()] == [second.json()["id"]]

    third = client.post("/api/analysis/run", json={"evidence_ids": file_ids})
    previous_delete = client.request(
        "DELETE", "/api/analysis/previous", json={"confirm_deletion": True}
    )
    assert previous_delete.status_code == 200
    assert previous_delete.json()["deleted_sessions"] == 1
    assert [item["id"] for item in client.get("/api/analysis").json()] == [third.json()["id"]]

    fourth = client.post("/api/analysis/run", json={"evidence_ids": file_ids[:1]})
    individual_delete = client.request(
        "DELETE",
        f"/api/analysis/{third.json()['id']}",
        json={"confirm_deletion": True},
    )
    assert individual_delete.status_code == 200
    assert [item["id"] for item in client.get("/api/analysis").json()] == [fourth.json()["id"]]

    fifth = client.post("/api/analysis/run", json={"evidence_ids": file_ids})
    all_delete = client.request(
        "DELETE", "/api/analysis", json={"confirm_deletion": True}
    )
    assert all_delete.status_code == 200
    assert all_delete.json()["deleted_sessions"] == 2
    assert client.get("/api/analysis").json() == []
    assert {
        item["id"]: item["sha256"] for item in client.get("/api/files").json()
    } == original_hashes
    post_delete_statistics = client.get("/api/dashboard/statistics").json()
    assert post_delete_statistics["total_uploaded"] == 2
    assert post_delete_statistics["unique_image_contents"] == 1
    assert post_delete_statistics["exact_duplicate_pairs"] == 0

    with main_module.SessionLocal() as db:
        deletion_actions = {
            entry.action
            for entry in db.query(AuditLog).all()
            if entry.action in {
                "analysis_sessions_deleted",
                "previous_analysis_sessions_cleared",
                "analysis_session_deleted",
                "all_analysis_sessions_cleared",
            }
        }
        assert deletion_actions == {
            "analysis_sessions_deleted",
            "previous_analysis_sessions_cleared",
            "analysis_session_deleted",
            "all_analysis_sessions_cleared",
        }
        assert db.query(AuditLog).filter(AuditLog.action == "analysis_completed").count() == 5


def test_bulk_delete_analysis_results_preserves_evidence_and_lifetime_pairs(client):
    upload = client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", image_bytes(), "image/png")),
            ("files", ("exact.png", image_bytes(), "image/png")),
            ("files", ("near.png", image_bytes("same pixels"), "image/png")),
        ],
    )
    evidence_ids = [item["id"] for item in upload.json()["files"]]
    analysis = client.post("/api/analysis/run", json={}).json()
    analysis_id = analysis["id"]
    exact = next(item for item in analysis["results"] if item["classification"] == "exact_duplicate")

    authorization = client.headers.pop("Authorization")
    analyst = client.post(
        "/api/auth/login",
        json={"username": "test-analyst", "password": "test-analyst-password-123"},
    ).json()
    client.headers["Authorization"] = f"Bearer {analyst['access_token']}"
    forbidden = client.request(
        "DELETE",
        f"/api/analysis/{analysis_id}/results/selected",
        json={"result_ids": [exact["id"]], "confirm_deletion": True},
    )
    assert forbidden.status_code == 403
    client.headers["Authorization"] = authorization

    unconfirmed = client.request(
        "DELETE",
        f"/api/analysis/{analysis_id}/results",
        json={"classification": "exact_duplicate"},
    )
    assert unconfirmed.status_code == 400
    deleted_exact = client.request(
        "DELETE",
        f"/api/analysis/{analysis_id}/results/selected",
        json={"result_ids": [exact["id"]], "confirm_deletion": True},
    )
    assert deleted_exact.status_code == 200
    assert deleted_exact.json()["deleted_results"] == 1
    refreshed = client.get(f"/api/analysis/{analysis_id}").json()
    assert refreshed["exact_duplicate_count"] == 0
    assert all(item["id"] != exact["id"] for item in refreshed["results"])

    deleted_near = client.request(
        "DELETE",
        f"/api/analysis/{analysis_id}/results",
        json={"classification": "potential_near_duplicate", "confirm_deletion": True},
    )
    assert deleted_near.status_code == 200
    assert deleted_near.json()["near_duplicate_count"] == 0
    assert len(client.get("/api/files").json()) == 3
    lifetime = client.get("/api/dashboard/statistics").json()["overall"]
    assert lifetime["total_exact_duplicate_pairs_detected"] == 1
    assert lifetime["total_potential_near_duplicate_pairs_detected"] >= 1
    assert client.get(f"/api/analysis/{analysis_id}").json()["results"] == []

    with main_module.SessionLocal() as db:
        assert db.query(AnalysisPairHistory).filter(
            AnalysisPairHistory.analysis_id == analysis_id
        ).count() >= 1
        assert db.query(AuditLog).filter(
            AuditLog.action == "analysis_results_deleted"
        ).count() == 2
        assert {
            item.id
            for item in db.query(EvidenceFile).filter(EvidenceFile.id.in_(evidence_ids)).all()
        } == set(evidence_ids)


def test_dashboard_statistics_use_database_pairs_and_ignore_archived_activity(client):
    upload = client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", image_bytes(), "image/png")),
            ("files", ("copy.png", image_bytes(), "image/png")),
            ("files", ("metadata-copy.png", image_bytes("same pixels"), "image/png")),
        ],
    )
    assert upload.status_code == 200
    evidence_ids = [item["id"] for item in client.get("/api/files").json()]
    first = client.post("/api/analysis/run", json={"evidence_ids": evidence_ids})
    second = client.post("/api/analysis/run", json={"evidence_ids": evidence_ids})
    assert first.status_code == second.status_code == 200

    latest = client.get("/api/dashboard/statistics", params={"analysis_scope": "latest"}).json()
    all_runs = client.get("/api/dashboard/statistics", params={"analysis_scope": "all"}).json()
    assert latest["total_uploaded"] == 3
    assert latest["unique_image_contents"] == 2
    assert latest["exact_duplicate_pairs"] == 1
    assert all_runs["analysis_runs_count"] == 2
    assert all_runs["exact_duplicate_pairs"] == 1
    assert all_runs["potential_near_duplicate_pairs"] == latest["potential_near_duplicate_pairs"]
    assert latest["total_uploaded"] == all_runs["total_uploaded"]
    range_dates = [
        datetime.fromisoformat(item["created_at"])
        .astimezone(ZoneInfo("Asia/Kolkata"))
        .date()
        for item in client.get("/api/files").json()
    ]
    range_dates.extend(
        datetime.fromisoformat(result.json()["created_at"])
        .astimezone(ZoneInfo("Asia/Kolkata"))
        .date()
        for result in (first, second)
    )
    date_filtered = client.get(
        "/api/dashboard/statistics",
        params={
            "start_date": min(range_dates).isoformat(),
            "end_date": max(range_dates).isoformat(),
            "analysis_scope": "all",
        },
    ).json()
    assert date_filtered["total_uploaded"] == 3
    assert date_filtered["analysis_runs_count"] == 2

    empty_range = client.get(
        "/api/dashboard/statistics",
        params={"start_date": "2099-01-01", "end_date": "2099-01-31"},
    ).json()
    assert empty_range["total_uploaded"] == 3
    assert empty_range["analysis_runs_count"] == 0
    assert client.get(
        "/api/dashboard/statistics",
        params={"start_date": "2026-02-01", "end_date": "2026-01-01"},
    ).status_code == 400

    client.post("/api/dashboard/activity/archive-visible", json={})
    after_clear = client.get("/api/dashboard/statistics", params={"analysis_scope": "all"}).json()
    all_runs.pop("updated_at")
    after_clear.pop("updated_at")
    assert after_clear == all_runs


def test_current_and_lifetime_statistics_survive_permanent_evidence_and_analysis_deletion(client):
    seven_upload = client.post(
        "/api/files/upload",
        files=[
            ("files", (f"initial-{index}.png", image_bytes(), "image/png"))
            for index in range(7)
        ],
    )
    assert seven_upload.status_code == 200
    stats = client.get("/api/dashboard/statistics").json()
    assert stats["current_workspace"]["current_uploaded_files"] == 7
    assert stats["current_workspace"]["current_unique_image_contents"] == 1
    assert stats["overall"]["total_files_ever_uploaded"] == 7
    assert stats["current_analysis"] == {
        "analysis_id": None,
        "evidence_files_included": 0,
        "images_included": 0,
        "exact_duplicate_pairs": 0,
        "potential_near_duplicate_pairs": 0,
        "unique_images_analysed": 0,
        "unique_evidence_contents_analysed": 0,
        "unique_images_complete": True,
        "analysis_datetime": None,
        "status": "not_started",
    }

    evidence_ids = [item["id"] for item in client.get("/api/files").json()]
    missing_confirmation = client.request(
        "DELETE",
        "/api/files/permanent",
        json={"evidence_ids": evidence_ids},
    )
    assert missing_confirmation.status_code == 400

    deleted = client.request(
        "DELETE",
        "/api/files/permanent",
        json={
            "evidence_ids": evidence_ids,
            "confirm_permanent_deletion": True,
        },
    )
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] == 7
    assert deleted.json()["evidence_records_preserved"] is True
    assert client.get("/api/files").json() == []
    tombstones = client.get("/api/files", params={"include_inactive": True}).json()
    assert len(tombstones) == 7
    assert all(item["storage_status"] == "deleted" for item in tombstones)
    stats = client.get("/api/dashboard/statistics").json()
    assert stats["current_workspace"]["current_uploaded_files"] == 0
    assert stats["current_workspace"]["current_unique_image_contents"] == 0
    assert stats["current_workspace"]["current_exact_duplicate_pairs"] == 0
    assert stats["current_workspace"]["current_potential_near_duplicate_pairs"] == 0
    assert stats["overall"]["total_files_ever_uploaded"] == 7
    assert stats["overall"]["total_files_permanently_deleted"] == 7
    with main_module.SessionLocal() as db:
        assert db.query(EvidenceFile).count() == 7
        assert db.query(ImageHashRecord).count() == 7

    three_upload = client.post(
        "/api/files/upload",
        files=[
            ("files", (f"new-{index}.png", image_bytes(), "image/png"))
            for index in range(3)
        ],
    )
    assert three_upload.status_code == 200
    stats = client.get("/api/dashboard/statistics").json()
    assert stats["current_workspace"]["current_uploaded_files"] == 3
    assert stats["overall"]["total_files_ever_uploaded"] == 10
    assert stats["overall"]["total_files_permanently_deleted"] == 7

    analysis = client.post("/api/analysis/run", json={})
    assert analysis.status_code == 200
    assert analysis.json()["exact_duplicate_count"] == 3
    stats = client.get("/api/dashboard/statistics").json()
    assert stats["current_workspace"]["current_exact_duplicate_pairs"] == 3
    assert stats["current_analysis"]["images_included"] == 3
    assert stats["current_analysis"]["unique_images_analysed"] == 1
    assert stats["current_analysis"]["exact_duplicate_pairs"] == 3
    assert stats["current_analysis"]["status"] == "completed"
    assert stats["current_analysis"]["analysis_datetime"] is not None
    assert stats["overall"]["total_analyses_performed"] == 1
    assert stats["overall"]["total_exact_duplicate_pairs_detected"] == 3
    assert stats["overall"]["total_unique_evidence_records_processed"] == 3

    deleted_analysis = client.request(
        "DELETE",
        f"/api/analysis/{analysis.json()['id']}",
        json={"confirm_deletion": True},
    )
    assert deleted_analysis.status_code == 200
    stats_after_analysis_delete = client.get("/api/dashboard/statistics").json()
    assert stats_after_analysis_delete["current_workspace"]["current_uploaded_files"] == 3
    assert stats_after_analysis_delete["current_workspace"]["current_exact_duplicate_pairs"] == 0
    assert stats_after_analysis_delete["current_analysis"]["status"] == "not_started"
    assert stats_after_analysis_delete["current_analysis"]["images_included"] == 0
    assert stats_after_analysis_delete["current_analysis"]["unique_images_analysed"] == 0
    assert stats_after_analysis_delete["overall"]["total_analyses_performed"] == 1
    assert stats_after_analysis_delete["overall"]["total_exact_duplicate_pairs_detected"] == 3
    assert stats_after_analysis_delete["overall"]["total_unique_evidence_records_processed"] == 3

    client.post("/api/dashboard/activity/archive-visible", json={})
    stats_after_activity_clear = client.get("/api/dashboard/statistics").json()
    assert stats_after_activity_clear["current_workspace"] == stats_after_analysis_delete["current_workspace"]
    assert stats_after_activity_clear["overall"] == stats_after_analysis_delete["overall"]

    new_evidence_ids = [item["id"] for item in client.get("/api/files").json()]
    final_delete = client.request(
        "DELETE",
        "/api/files/permanent",
        json={
            "evidence_ids": new_evidence_ids,
            "confirm_permanent_deletion": True,
        },
    )
    assert final_delete.status_code == 200
    stats_after_final_delete = client.get("/api/dashboard/statistics").json()
    assert stats_after_final_delete["current_workspace"]["current_uploaded_files"] == 0
    assert stats_after_final_delete["current_workspace"]["current_exact_duplicate_pairs"] == 0
    assert stats_after_final_delete["overall"]["total_files_ever_uploaded"] == 10
    assert stats_after_final_delete["overall"]["total_files_permanently_deleted"] == 10
    assert stats_after_final_delete["overall"]["total_exact_duplicate_pairs_detected"] == 3
    assert stats_after_final_delete["overall"]["total_unique_evidence_records_processed"] == 3

    with main_module.SessionLocal() as db:
        assert db.query(AnalysisHistoryRecord).count() == 1
        assert db.query(AnalysisEvidenceHistory).count() == 3
        assert db.query(AnalysisPairHistory).count() == 3
        assert db.query(EvidenceLifecycleEvent).filter(
            EvidenceLifecycleEvent.event_type == "permanently_deleted"
        ).count() == 10
        assert db.query(AuditLog).filter(
            AuditLog.action == "evidence_permanently_deleted"
        ).count() == 10


def test_missing_payload_is_flagged_and_excluded_without_deleting_forensic_records(client):
    upload = client.post(
        "/api/files/upload",
        files=[("files", ("missing-later.png", image_bytes(), "image/png"))],
    )
    assert upload.status_code == 200
    evidence_id = client.get("/api/files").json()[0]["id"]

    with main_module.SessionLocal() as db:
        evidence = db.get(EvidenceFile, evidence_id)
        payload_path = evidence.stored_path
        retained_hash = evidence.sha256
    Path(payload_path).unlink()

    stats = client.get("/api/dashboard/statistics").json()
    assert stats["current_workspace"]["current_uploaded_files"] == 0
    assert stats["current_workspace"]["current_unique_image_contents"] == 0
    assert stats["overall"]["total_files_ever_uploaded"] == 1
    inactive = client.get("/api/files", params={"include_inactive": True}).json()[0]
    assert inactive["storage_status"] == "missing"
    with main_module.SessionLocal() as db:
        evidence = db.get(EvidenceFile, evidence_id)
        assert evidence.sha256 == retained_hash
        assert db.query(ImageHashRecord).filter(
            ImageHashRecord.evidence_id == evidence_id
        ).one()
        assert db.query(EvidenceLifecycleEvent).filter(
            EvidenceLifecycleEvent.event_type == "permanently_deleted"
        ).count() == 0
        assert db.query(AuditLog).filter(
            AuditLog.action == "evidence_storage_missing"
        ).count() == 1


def test_lifetime_pair_totals_deduplicate_repeated_analysis_sessions(client):
    client.post(
        "/api/files/upload",
        files=[
            ("files", ("first.png", image_bytes(), "image/png")),
            ("files", ("copy.png", image_bytes(), "image/png")),
        ],
    )
    first = client.post("/api/analysis/run", json={})
    second = client.post("/api/analysis/run", json={})
    assert first.status_code == second.status_code == 200
    stats = client.get("/api/dashboard/statistics", params={"analysis_scope": "all"}).json()
    assert stats["overall"]["total_analyses_performed"] == 2
    assert stats["overall"]["total_exact_duplicate_pairs_detected"] == 1
    assert stats["overall"]["total_unique_evidence_records_processed"] == 2
    selected_stats = client.get(
        "/api/dashboard/statistics",
        params={"analysis_id": first.json()["id"]},
    ).json()
    assert selected_stats["current_analysis"]["analysis_id"] == first.json()["id"]
    assert selected_stats["current_analysis"]["images_included"] == 2
    assert client.get(
        "/api/dashboard/statistics",
        params={"analysis_id": 9999},
    ).status_code == 404


def test_original_vs_copy_assessment_requires_and_records_documented_source(client):
    upload = client.post(
        "/api/files/upload",
        files=[
            ("files", ("source.png", image_bytes(), "image/png")),
            ("files", ("derived.png", image_bytes("different metadata"), "image/png")),
        ],
    )
    assert upload.status_code == 200
    files = client.get("/api/files").json()
    first_id, second_id = [item["id"] for item in files]

    comparison = client.get(f"/api/provenance/compare/{first_id}/{second_id}")
    assert comparison.status_code == 200
    assert comparison.json()["findings"]["sha256_identical"] is False
    assert comparison.json()["findings"]["phash_hamming_distance"] == 0
    assert comparison.json()["findings"]["phash_similarity_percent"] == 100.0
    assert comparison.json()["conclusion"]["automated"]["classification"] == "insufficient_evidence"
    assert comparison.json()["images"][0]["source_filesystem_timestamp"] is None
    assert comparison.json()["images"][0]["stored_payload_timestamp_status"] == "available"
    assert comparison.json()["images"][0]["stored_payload_timestamps"]["modification"] is not None
    assert "server-side stored copy" in comparison.json()["images"][0]["stored_payload_timestamp_warning"]

    assessment_payload = {
        "evidence_a_id": first_id,
        "evidence_b_id": second_id,
        "classification": "verified_provenance",
        "investigator": "Investigator A",
        "decision_notes": "Archive entry matched and acquisition record reviewed.",
    }
    missing_source = client.post("/api/provenance/assessments", json=assessment_payload)
    assert missing_source.status_code == 400

    assessment_payload.update({
        "source_evidence_id": first_id,
        "trusted_source_reference": "Archive record AR-42",
        "chain_of_custody_notes": "Received sealed from the documented archive custodian.",
    })
    saved = client.post("/api/provenance/assessments", json=assessment_payload)
    assert saved.status_code == 200
    assert saved.json()["classification"] == "verified_provenance"
    assert saved.json()["source_evidence_id"] == first_id

    reverse_comparison = client.get(f"/api/provenance/compare/{second_id}/{first_id}")
    assert reverse_comparison.status_code == 200
    assert len(reverse_comparison.json()["assessments"]) == 1
    source_image = next(
        image for image in reverse_comparison.json()["images"]
        if image["id"] == first_id
    )
    assert source_image["provenance"][0]["trusted_source_reference"] == "Archive record AR-42"
    final_conclusion = reverse_comparison.json()["conclusion"]
    assert final_conclusion["investigator"]["classification"] == "likely_original_source"
    assert final_conclusion["investigator"]["candidate_original_evidence_id"] == first_id
    assert final_conclusion["investigator"]["candidate_copy_evidence_id"] is None
    assert not str(final_conclusion["investigator"]["confidence"]).endswith("%")
    assert client.get("/api/files").json()[0]["sha256"] == files[0]["sha256"]
    with main_module.SessionLocal() as db:
        assert db.query(AuditLog).filter(
            AuditLog.action == "original_copy_assessment_recorded"
        ).count() == 1
