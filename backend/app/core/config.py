from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "PIXELTRACE"
    database_url: str = "sqlite:///./storage/pixeltrace.db"
    upload_dir: str = "./storage/uploads"
    max_upload_size_mb: int = Field(default=25, ge=1)
    max_upload_files: int = Field(default=50, ge=1, le=500)
    max_upload_batch_size_mb: int = Field(default=100, ge=1)
    phash_size: int = Field(default=8, ge=2, le=32)
    near_duplicate_threshold: int = Field(default=10, ge=0)
    cors_origins: str = "http://localhost:5173"
    auth_admin_username: str | None = None
    auth_admin_password: str | None = None
    auth_analyst_username: str | None = None
    auth_analyst_password: str | None = None
    auth_signing_key: str | None = None
    auth_token_ttl_minutes: int = Field(default=60, ge=5, le=1440)

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    @property
    def upload_path(self) -> Path:
        return Path(self.upload_dir).resolve()

    @property
    def storage_path(self) -> Path:
        return Path("./storage").resolve()


settings = Settings()

