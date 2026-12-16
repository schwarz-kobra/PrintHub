from __future__ import annotations

import hashlib
import secrets
from abc import ABC, abstractmethod
from pathlib import Path

from .config import get_settings


class StorageBackend(ABC):
    """Austauschbare Speicher-Schnittstelle (Lokal / Cloudflare R2)."""

    @abstractmethod
    def put_object(self, key: str, data: bytes, content_type: str) -> str:
        raise NotImplementedError

    @abstractmethod
    def get_object(self, key: str) -> bytes:
        raise NotImplementedError

    @abstractmethod
    def delete_object(self, key: str) -> None:
        raise NotImplementedError


class LocalDiskStorage(StorageBackend):
    def __init__(self, base_dir: str) -> None:
        self.base_path = Path(base_dir).resolve()
        self.base_path.mkdir(parents=True, exist_ok=True)

    def _safe_path(self, key: str) -> Path:
        target = (self.base_path / key).resolve()
        if not str(target).startswith(str(self.base_path) + "/"):
            raise ValueError("Path Traversal erkannt.")
        return target

    def put_object(self, key: str, data: bytes, content_type: str) -> str:
        target = self._safe_path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return key

    def get_object(self, key: str) -> bytes:
        target = self._safe_path(key)
        return target.read_bytes()

    def delete_object(self, key: str) -> None:
        target = self._safe_path(key)
        if target.exists():
            target.unlink()


class CloudflareR2Storage(StorageBackend):
    """S3-kompatibles Backend für Cloudflare R2 (per Umgebungsvariablen aktivierbar)."""

    def __init__(self) -> None:
        import boto3

        settings = get_settings()
        self.bucket = settings.r2_bucket_name
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.r2_endpoint_url,
            aws_access_key_id=settings.r2_access_key_id,
            aws_secret_access_key=settings.r2_secret_access_key,
            region_name="auto",
        )

    def put_object(self, key: str, data: bytes, content_type: str) -> str:
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)
        return key

    def get_object(self, key: str) -> bytes:
        resp = self.client.get_object(Bucket=self.bucket, Key=key)
        return resp["Body"].read()

    def delete_object(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)


def get_storage() -> StorageBackend:
    settings = get_settings()
    if settings.storage_backend == "r2" and settings.r2_bucket_name:
        return CloudflareR2Storage()
    return LocalDiskStorage(settings.local_upload_dir)


def generate_storage_key(ext: str, content: bytes) -> tuple[str, str]:
    checksum = hashlib.sha256(content).hexdigest()
    key = f"docs/{secrets.token_hex(16)}{ext}"
    return key, checksum
