"""Ausgehender HTTPS-Client für die Kommunikation mit PrintHub Cloud (Render)."""

from __future__ import annotations

from typing import Any

import requests


class PrintHubApiClient:
    def __init__(self, base_url: str, device_token: str = "") -> None:
        self.base_url = base_url.rstrip("/")
        if not self.base_url.startswith("https://") and not self.base_url.startswith("http://localhost"):
            raise ValueError("Cloud-URL muss HTTPS verwenden.")
        self.device_token = device_token
        self.session = requests.Session()
        self.session.verify = True  # Strikte TLS-Zertifikatsprüfung

    def _headers(self) -> dict[str, str]:
        headers = {"Accept": "application/json"}
        if self.device_token:
            headers["Authorization"] = f"Bearer {self.device_token}"
        return headers

    def pair_device(self, pairing_code: str, device_name: str, local_ip: str) -> dict[str, str]:
        resp = self.session.post(
            f"{self.base_url}/api/v1/agent/pair",
            json={
                "pairing_code": pairing_code,
                "device_name": device_name,
                "local_ip": local_ip,
                "firmware_version": "1.0.0",
            },
            timeout=15,
        )
        resp.raise_for_status()
        data = resp.json()
        self.device_token = data["device_token"]
        return data

    def send_heartbeat(
        self, local_ip: str, printer_status: str, printer_detail: str
    ) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/v1/agent/heartbeat",
            headers=self._headers(),
            json={
                "local_ip": local_ip,
                "printer_status": printer_status,
                "printer_detail": printer_detail,
            },
            timeout=10,
        )
        resp.raise_for_status()
        return resp.json()

    def fetch_next_job(self) -> dict[str, Any] | None:
        resp = self.session.get(
            f"{self.base_url}/api/v1/agent/jobs/next",
            headers=self._headers(),
            timeout=10,
        )
        resp.raise_for_status()
        return resp.json().get("job")

    def ack_job(
        self,
        job_uid: str,
        status: str,
        error_message: str = "",
        unclear_reason: str = "",
    ) -> None:
        resp = self.session.post(
            f"{self.base_url}/api/v1/agent/jobs/{job_uid}/ack",
            headers=self._headers(),
            json={
                "status": status,
                "error_message": error_message[:400],
                "unclear_reason": unclear_reason[:400],
            },
            timeout=10,
        )
        resp.raise_for_status()

    def download_document(self, document_id: int) -> bytes:
        resp = self.session.get(
            f"{self.base_url}/api/v1/agent/documents/{document_id}",
            headers=self._headers(),
            timeout=30,
        )
        resp.raise_for_status()
        return resp.content
