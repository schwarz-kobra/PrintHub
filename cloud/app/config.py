from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "production"
    database_url: str = "postgresql://printhub:password@localhost:5432/printhub"
    secret_key: str = ""
    trusted_proxy_ips: str = "127.0.0.1"
    allowed_origins: str = ""
    cloudflare_proxied: bool = False

    initial_admin_email: str = "admin@printhub.local"
    initial_admin_password: str = ""

    storage_backend: str = "local"  # 'local' | 'r2'
    local_upload_dir: str = "/tmp/printhub_uploads"
    max_upload_mb: int = 15

    r2_endpoint_url: str = ""
    r2_bucket_name: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
