#!/usr/bin/env python3
"""Checks for the reviewer demo. Does not start the compose stack."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
COMPOSE = REPO / "docker/reviewer-server/compose.yaml"
SEED = REPO / "scripts/reviewer-server-seed.py"
ART = REPO / ".openbot-build/reviewer-server-e2e.json"
IMAGE = "ghcr.io/ggml-org/llama.cpp:server@sha256:cfef440273086f0ee90eb12760ec5759036e43e8e34288ad7479e94f13127ca6"

FORBIDDEN = (
    "privileged:",
    "network_mode:",
    "host.docker.internal",
    "/home/ubuntu",
    "/var/lib/docker",
    "sk-",
    "ports:",
    "mode=0755",
    "mode=755",
    "build:",
)


def record(results: list[dict[str, object]], name: str, ok: bool, detail: str) -> None:
    results.append({"name": name, "ok": ok, "detail": detail})
    print(("ok  " if ok else "fail") + f" {name}: {detail}")


def check_compose(results: list[dict[str, object]]) -> None:
    text = COMPOSE.read_text(encoding="utf-8")
    required = (
        "internal: true",
        "gateway_mode_ipv4: isolated",
        "gw_priority: 100",
        "name: openbot",
        "name: reviewer-inference",
        "name: reviewer-model-1218",
        "cap_drop:",
        IMAGE,
        "/models/demo.gguf",
        "--alias",
        "--log-disable",
        "mem_limit: 3g",
        'cpus: "3.0"',
        "/run/openbot:size=16m,mode=0700,uid=1000,gid=1000",
        "read_only: true",
    )
    missing = [item for item in required if item not in text]
    forbidden = [item for item in FORBIDDEN if item in text]
    email = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", text)
    inference = text.split("\n  inference:\n", 1)[1].split("\n  openbot:\n", 1)[0]
    openbot = text.split("\n  openbot:\n", 1)[1]
    inference_on_openbot = "\n      - openbot" in inference or "\n      openbot:" in inference
    run_mount = "/run:size" in text or "\n      - /run:" in text
    joined = "reviewer-inference:" in openbot and "priority: 100" in openbot and "\n      - reviewer-inference" in inference
    flags = all(flag in inference for flag in ("-c", "32768", "-n", "256", "-t", "3", "-np", "1", "demo"))
    ok = not missing and not forbidden and email is None and not inference_on_openbot and not run_mount and joined and flags
    detail = "isolated" if ok else f"missing={missing} forbidden={forbidden} email={bool(email)} run_mount={run_mount}"
    record(results, "compose-isolation", ok, detail)


def check_seed(results: list[dict[str, object]]) -> None:
    live = subprocess.run([sys.executable, str(SEED), "--data", "/data"], capture_output=True, text=True)
    record(results, "seed-refuses-live", live.returncode != 0 and "Refusing the live path" in live.stderr, "refused" if live.returncode else "wrote")
    with tempfile.TemporaryDirectory(prefix="reviewer-seed-") as temp:
        seeded = subprocess.run([sys.executable, str(SEED), "--data", temp], capture_output=True, text=True)
        root = Path(temp)
        db = root / ".config/OpenBot/openbot.db"
        welcome = root / "OpenBot/Agents/guide/welcome.txt"
        provider = (root / ".codex/config.toml").read_text(encoding="utf-8") if seeded.returncode == 0 else ""
        import sqlite3

        agents = 0
        failed = 0
        workspace = ""
        model = ""
        if db.exists():
            connection = sqlite3.connect(db)
            agents = connection.execute("SELECT COUNT(*) FROM projection_agents").fetchone()[0]
            failed = connection.execute(
                "SELECT COUNT(*) FROM projection_thread_messages WHERE status = 'failed'"
            ).fetchone()[0]
            workspace = connection.execute(
                "SELECT json_extract(agent_json, '$.workspacePath') FROM projection_agents WHERE agent_id = 'guide'"
            ).fetchone()[0]
            model = connection.execute(
                "SELECT json_extract(agent_json, '$.model') FROM projection_agents WHERE agent_id = 'guide'"
            ).fetchone()[0]
            version = connection.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]
            files = connection.execute(
                "SELECT path FROM projection_attachments WHERE owner_kind='generated'"
            ).fetchall()
            assert len(files) == 3 and all((Path(temp) / Path(row[0]).relative_to('/data')).is_file() for row in files)
            assert connection.execute(
                "SELECT COUNT(*) FROM projection_thread_messages WHERE json_array_length(message_json, '$.attachments')=1"
            ).fetchone()[0] == 3
            connection.close()
        else:
            version = None
        ok = (
            seeded.returncode == 0
            and agents == 3
            and failed == 0
            and workspace == "/data/OpenBot/Agents/guide"
            and model == "demo"
            and version == 8
            and welcome.exists()
            and "requires_openai_auth = false" in provider
            and "http://inference:8080/v1" in provider
            and 'model = "demo"' in provider
            and 'sandbox_mode = "workspace-write"' in provider
            and 'model_context_window = 32768' in provider
            and 'wire_api = "responses"' in provider
        )
        record(results, "seed", ok, f"agents={agents} failed={failed} schema={version}")
        again = subprocess.run([sys.executable, str(SEED), "--data", temp], capture_output=True, text=True)
        record(results, "seed-second-run", again.returncode != 0, "refused" if again.returncode else "wrote again")


def main() -> None:
    results: list[dict[str, object]] = []
    check_compose(results)
    check_seed(results)
    ok = all(item["ok"] for item in results)
    ART.parent.mkdir(parents=True, exist_ok=True)
    ART.write_text(json.dumps({"ok": ok, "checks": results}, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {ART.name} ok={ok}")
    raise SystemExit(0 if ok else 1)


if __name__ == "__main__":
    main()
