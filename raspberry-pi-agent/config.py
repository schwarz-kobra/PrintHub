"""Konfigurationsverwaltung für den PrintHub Raspberry-Pi-Agenten."""

from __future__ import annotations

import json
import os
import socket
from dataclasses import asdict, dataclass
from pathlib import Path

CONFIG_DIR = Path(os.environ.get("PRINTHUB_AGENT_DIR", "/etc/printhub-agent"))
CONFIG_PATH = CONFIG_DIR / "config.json"


@dataclass
class AgentConfig:
    cloud_url: str = ""
    device_uid: str = ""
    device_token: str = ""
    device_name: str = socket.gethostname()
    usb_vendor_id: str = "0x04b8"
    usb_product_id: str = "0x0e15"
    usb_device_path: str = "/dev/usb/lp0"
    cups_printer_name: str = ""
    poll_interval_sec: int = 3
    heartbeat_interval_sec: int = 20
    paper_width_mm: int = 80
    print_density: int = 2
    auto_feed_lines: int = 4
    auto_cut: bool = True


def load_config() -> AgentConfig:
    if not CONFIG_PATH.exists():
        return AgentConfig()
    data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    cfg = AgentConfig()
    for key, val in data.items():
        if hasattr(cfg, key):
            setattr(cfg, key, val)
    return cfg


def save_config(cfg: AgentConfig) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(asdict(cfg), indent=2, ensure_ascii=False), encoding="utf-8")
    os.chmod(CONFIG_PATH, 0o600)
