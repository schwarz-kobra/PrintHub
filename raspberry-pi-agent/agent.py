"""PrintHub Raspberry-Pi-Agent — Hauptdienst für ausgehende HTTPS-Verbindung."""

from __future__ import annotations

import argparse
import logging
import signal
import socket
import sys
import time

from .api_client import PrintHubApiClient
from .config import AgentConfig, load_config, save_config
from .printer import check_printer_status, print_job

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("printhub-agent")

_RUNNING = True


def _handle_signal(_sig, _frame):
    global _RUNNING
    _RUNNING = False


def get_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


def run_pairing(cloud_url: str, pairing_code: str, device_name: str) -> None:
    cfg = load_config()
    cfg.cloud_url = cloud_url.rstrip("/")
    cfg.device_name = device_name
    client = PrintHubApiClient(cfg.cloud_url)
    res = client.pair_device(pairing_code, device_name, get_local_ip())
    cfg.device_uid = res["device_uid"]
    cfg.device_token = res["device_token"]
    save_config(cfg)
    logger.info("Gerät erfolgreich gekoppelt: %s", cfg.device_uid)


def run_loop() -> None:
    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    cfg = load_config()
    if not cfg.cloud_url or not cfg.device_token:
        logger.error("Agent nicht gekoppelt. Bitte zuerst --pair ausführen.")
        sys.exit(1)

    client = PrintHubApiClient(cfg.cloud_url, cfg.device_token)
    last_heartbeat = 0.0
    backoff = 2

    while _RUNNING:
        now = time.monotonic()
        try:
            if now - last_heartbeat >= cfg.heartbeat_interval_sec:
                p_status, p_detail = check_printer_status(cfg)
                hb = client.send_heartbeat(get_local_ip(), p_status, p_detail)
                p_cfg = hb.get("printer_config") or {}
                if p_cfg:
                    cfg.paper_width_mm = int(p_cfg.get("paper_width_mm", cfg.paper_width_mm))
                    cfg.print_density = int(p_cfg.get("print_density", cfg.print_density))
                    cfg.auto_feed_lines = int(p_cfg.get("auto_feed_lines", cfg.auto_feed_lines))
                    cfg.auto_cut = bool(p_cfg.get("auto_cut", cfg.auto_cut))
                last_heartbeat = now

            job = client.fetch_next_job()
            if job:
                job_uid = job["job_uid"]
                logger.info("Verarbeite Auftrag %s (%s)", job_uid, job.get("title"))
                doc_bytes = None
                if job.get("document_id"):
                    doc_bytes = client.download_document(int(job["document_id"]))

                # Status auf 'Wird gedruckt' setzen, bevor USB-Ausgabe beginnt
                client.ack_job(job_uid, "Wird gedruckt")
                try:
                    print_job(cfg, job, doc_bytes)
                    client.ack_job(job_uid, "Erfolgreich")
                    logger.info("Auftrag %s erfolgreich gedruckt.", job_uid)
                except Exception as print_err:
                    # Wenn während des USB-Transfers ein Abbruch auftritt, Status sauber melden
                    logger.exception("Druckfehler bei %s", job_uid)
                    try:
                        client.ack_job(job_uid, "Fehlgeschlagen", error_message=str(print_err))
                    except Exception:
                        logger.error("Ergebnis für %s konnte nicht gemeldet werden (Cloud wird Status auf 'Unklar' setzen).", job_uid)

            backoff = 2
            time.sleep(cfg.poll_interval_sec)

        except Exception as net_err:
            logger.warning("Verbindungsfehler (%s). Neuer Versuch in %ss...", net_err, backoff)
            time.sleep(backoff)
            backoff = min(60, backoff * 2)


def main() -> None:
    parser = argparse.ArgumentParser(description="PrintHub Raspberry Pi Agent")
    parser.add_argument("--pair", action="store_true", help="Gerät mit Cloud-Server koppeln")
    parser.add_argument("--url", default="", help="PrintHub Cloud HTTPS-URL")
    parser.add_argument("--code", default="", help="Einmaliger Kopplungscode")
    parser.add_argument("--name", default=socket.gethostname(), help="Gerätename")
    args = parser.parse_args()

    if args.pair:
        if not args.url or not args.code:
            parser.error("--pair erfordert --url und --code")
        run_pairing(args.url, args.code, args.name)
    else:
        run_loop()


if __name__ == "__main__":
    main()
