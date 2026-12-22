# PIXELTRACE
**See Beyond the Pixels.**

PIXELTRACE is a React and FastAPI digital-forensics application for locating byte-identical image files and potential visually similar images. It preserves investigator review: a similarity score is not proof of common origin, and evidence payloads are removed only through an explicit, confirmed permanent-deletion action.

## Features
- Multiple-image intake with extension, content, and file-size validation.
- SHA-256 exact duplicate matching and configurable perceptual-hash comparisons.
- Hamming distance, hash similarity score, pairwise candidate review, and conservative groups.
- Image metadata, evidence library, comparison view, dashboard statistics, and audit history.
- Separate active-workspace and lifetime statistics, with retained evidence and analysis history after deletion.
- Downloadable PDF reports with hashes, analysis settings, findings, and limitations.
- SQLite persistence and generated storage identifiers.

## Project layout
```text
frontend/                 React + Vite user interface
  public/
  src/
    assets/ components/ context/ hooks/ layouts/ pages/ services/ styles/ utils/
backend/                  FastAPI application
  app/
    api/routes/ core/ database/ forensic/ models/ schemas/ services/ utils/
  reports/                Reserved local report workspace
  storage/                SQLite database and ignored uploads
  tests/
README.md
.gitignore
```

## Prerequisites
- Python 3.10 or newer
- Node.js 18 or newer and npm

## Windows setup
Run commands from the project root in PowerShell.

### Configure environment
```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```
Set `AUTH_SIGNING_KEY` in `backend\.env` to a unique random value of at least 32 characters (required for signed access tokens), for example:
```powershell
python -c "import secrets; print(secrets.token_hex(32))"
```
`AUTH_ADMIN_USERNAME` and `AUTH_ADMIN_PASSWORD` are optional; leave them blank for self-service analyst accounts. Admin credentials are needed only for administrator-only operations. `AUTH_ANALYST_USERNAME` and `AUTH_ANALYST_PASSWORD` are also optional. Keep real `.env` files, uploaded evidence, databases, and virtual environments out of Git.

### Start the backend
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
Set-Location backend
python -m uvicorn app.main:app --reload
```
The API listens at `http://localhost:8000`; OpenAPI documentation is available at `http://localhost:8000/docs`.

### Start the frontend
Open another PowerShell terminal in the project root:
```powershell
Set-Location frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Configure the frontend API address with `VITE_API_URL` in `frontend\.env`.

## API endpoints
- `GET /api/health`
- `POST /api/auth/login` — body `{"username": "...", "password": "..."}`; returns a short-lived bearer token
- `POST /api/auth/register` — creates an immediately active analyst account; usernames must be 6–64 characters and passwords must contain 6–128 characters
- `GET /api/auth/registrations/pending` — administrator-only list of registration requests
- `POST /api/auth/registrations/{account_id}/approve` — administrator-only activation as an analyst
- `GET /api/dashboard`
- `GET /api/dashboard/statistics?analysis_scope=latest|all&start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` — returns `current_workspace` and `overall`; scope/date filters affect current pair counts, not active file totals or lifetime totals
- `POST /api/dashboard/activity/archive-selected` — body `{"audit_ids": [1, 2]}`; hides selected dashboard activity entries
- `POST /api/dashboard/activity/archive-visible` — archives activity from the dashboard feed
- `GET /api/history?search=<filename>`
- `DELETE /api/history/selected` — body `{"entry_ids": [1, 2], "confirm_deletion": true}`; removes history visibility only
- `DELETE /api/history` — body `{"confirm_deletion": true, "search": ""}`; clears all or matching history visibility only
- `GET /api/dashboard/audit` — administrator-only protected audit history
- `POST /api/files/upload` — multipart field `files`, supports multiple images
- `GET /api/files?include_inactive=true` — include missing, inconsistent, and permanently deleted evidence records
- `DELETE /api/files/permanent` — body `{"evidence_ids": [1, 2], "confirm_permanent_deletion": true}`; removes payloads only after explicit confirmation and retains database evidence/hash records
- `GET /api/files/{file_id}`
- `GET /api/files/{file_id}/image`
- `POST /api/analysis/run` — optional JSON fields `hash_size`, `near_duplicate_threshold`, and selected `evidence_ids`
- `GET /api/analysis` — analysis-session history
- `GET /api/analysis/{analysis_id}`
- `DELETE /api/analysis/{analysis_id}` — body `{"confirm_deletion": true}`; delete one session and its pairwise results only
- `DELETE /api/analysis/selected` — body `{"analysis_ids": [1, 2], "confirm_deletion": true}`; delete selected sessions and results
- `DELETE /api/analysis/previous` — body `{"confirm_deletion": true}`; delete sessions except the latest
- `DELETE /api/analysis` — body `{"confirm_deletion": true}`; clear all analysis sessions and results
- `DELETE /api/analysis/{analysis_id}/results/selected` — body `{"result_ids": [1, 2], "confirm_deletion": true}`; delete selected pair results only
- `DELETE /api/analysis/{analysis_id}/results` — body `{"classification": "exact_duplicate", "confirm_deletion": true}`; delete all results or one classification from a session
- `GET /api/reports/{analysis_id}` — PDF response
- `GET /api/provenance/compare/{evidence_a_id}/{evidence_b_id}` — side-by-side metadata/hash findings and recorded assessments
- `POST /api/provenance/assessments` — save investigator classification, source record, custody notes, and supporting rationale

## Tests and production build
From the project root:
```powershell
Set-Location backend
python -m pytest tests -v
Set-Location ..\frontend
npm run build
```

## Configuration
Backend settings are read from `backend\.env`: `DATABASE_URL`, `UPLOAD_DIR`, `MAX_UPLOAD_SIZE_MB` (per file), `MAX_UPLOAD_FILES` (per batch), `MAX_UPLOAD_BATCH_SIZE_MB` (aggregate batch size), `PHASH_SIZE`, `NEAR_DUPLICATE_THRESHOLD`, `CORS_ORIGINS`, and the `AUTH_*` credentials and token settings. Frontend uses `VITE_API_URL`. See the separate example files in each application folder.

PIXELTRACE stores timestamps in UTC and returns API timestamps with an explicit UTC offset. The dashboard, evidence library, and PDF reports display them in the fixed `Asia/Kolkata` timezone (IST), independent of the computer's local timezone.

All API routes except `/api/health`, `/api/auth/login`, and `/api/auth/register` require `Authorization: Bearer <token>`; pending-request listing and approval require an administrator token. Tokens expire after `AUTH_TOKEN_TTL_MINUTES` (5–1440; default 60); failed logins and registration requests are rate-limited per client address. Public registrations become active analyst accounts immediately; usernames and passwords must each be at least 6 characters. Passwords are stored as salted PBKDF2 hashes. Administrator credentials are optional for registration and analyst login, but administrator-only operations require a configured administrator account. The Forgot Password page directs users to their workspace administrator; this installation does not send reset emails. Only administrators can permanently delete evidence payloads, delete history or analysis sessions, or archive dashboard activity; analyst actions are read/review and analysis operations. Credentials and signing keys are read from `backend\.env` and must never be committed. Use HTTPS if the API is reachable beyond localhost.

History deletion is a soft deletion of history records. It preserves original evidence files, hashes, analysis results, and audit entries. Permanent payload deletion is a separate Evidence Library action; it preserves evidence metadata and hashes as tombstones and writes protected lifecycle and audit records. Missing or hash-mismatched payloads are flagged and excluded from current workspace counts rather than silently removed from the database.

Dashboard activity controls only archive entries from the feed. Source `audit_logs` are retained, and each archive operation is recorded separately in `audit_administration_records`; no permanent audit-record deletion endpoint is provided. Administrative deletion and archival records include the authenticated administrator's configured username.

Analysis history deletion removes session metadata and pairwise result rows only. Each deletion operation is added to `audit_logs`; original evidence files and SHA-256 records are retained. The app backfills the persisted image count for existing sessions during startup.

Dashboard statistics separate current workspace values from lifetime totals. Current counts include only active evidence whose payload exists. Lifetime upload/deletion totals use retained lifecycle and audit records; analysis totals survive session deletion, and immutable snapshots preserve unique pair identities and processed evidence IDs across analysis deletion. Repeated analysis sessions do not inflate distinct lifetime pair or evidence counts. Legacy analysis sessions deleted before pair/evidence snapshots were introduced cannot have their missing pair identities or selected evidence IDs reconstructed; the dashboard flags incomplete retained history and reports only recoverable distinct records. Clearing visible audit activity does not affect forensic statistics.

Duplicate Analysis presents side-by-side originality/provenance reviews for each detected pair, including SHA-256, pHash distance/similarity, dimensions, format, EXIF camera/software tags, available timestamps, and stored JPEG encoding fingerprints. The automated conclusion is Exact Duplicate only when SHA-256 matches; otherwise source direction remains Originality Undetermined unless an investigator records a supported assessment. Investigator conclusions and supporting notes are retained and audited, but external source references are not independently verified. Confidence is not expressed as a probability: exactness confidence applies only to byte identity, and source-direction confidence is not scored. Original source filesystem timestamps and most original encoder settings are unavailable from stored uploads.

## Forensic limitations
- SHA-256 identifies byte-identical contents; it cannot establish authorship or authenticity.
- pHash similarity is a comparison score, not a probability that files share an origin. Thresholds require calibration for each evidence set.
- Matching is pairwise. The conservative candidate groups require every pair in a group to match; a single link does not imply a whole group is identical.
- Metadata can be incomplete or altered and is not proof of capture time or authenticity.
- PIXELTRACE audit records are an application activity history, not a legally verified chain-of-custody system. Use validated forensic acquisition and evidence-handling procedures for real investigations.
- The configured accounts are local application credentials, not an external identity provider. Protect `.env` files, use HTTPS beyond localhost, and follow validated acquisition and retention procedures for real investigations.
