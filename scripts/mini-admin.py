#!/usr/bin/env python3
"""Private, read-only terminal view of Contabo, Dokploy and the Mac recovery reports."""

import datetime
import http.client
import json
import os
import subprocess
import time
from pathlib import Path

ROOT = Path.home() / "Backups/contabo-pokebots"


def deployments():
    # Do not follow redirects or send the API key to a user-provided URL.
    client = http.client.HTTPSConnection("dokploy-eu.stevmolina.com", timeout=40)
    try:
        client.request(
            "GET",
            "/api/project.all",
            headers={"x-api-key": os.environ["DOKPLOY_API_KEY"]},
        )
        response = client.getresponse()
        if response.status != 200:
            raise ValueError("Deployment query failed")
        projects = json.loads(response.read(2000000))
        statuses = {}
        for project in projects:
            if project["name"] != "Pokebots":
                continue
            for environment in project["environments"]:
                for app in environment["applications"]:
                    if app["name"] in ("Pokebots landing", "Pokebots account and web"):
                        status = app["applicationStatus"]
                        statuses[app["name"]] = (
                            status
                            if status in ("done", "running", "error", "idle")
                            else "unknown"
                        )
        if len(statuses) != 2:
            raise ValueError("Deployment inventory incomplete")
        return statuses
    finally:
        client.close()


def usage():
    # Keep the secret injected for the HTTPS request out of child processes.
    env = {
        k: os.environ[k] for k in ("PATH", "HOME", "SSH_AUTH_SOCK") if k in os.environ
    }
    raw = subprocess.check_output(
        [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "ProxyJump=none",
            "-o",
            "StrictHostKeyChecking=yes",
            "contabo",
            """set -eu
nproc
awk '/^MemAvailable:/ {print $2}' /proc/meminfo
df -B1 --output=avail / | tail -1
cut -d ' ' -f1 /proc/loadavg
""",
        ],
        env=env,
        timeout=60,
        text=True,
        stderr=subprocess.DEVNULL,
    )
    cores, memory, free, load = raw.split()
    return {
        "cpus": int(cores),
        "load_1m": float(load),
        "available_ram_gib": round(int(memory) / 2**20, 2),
        "free_disk_gib": round(int(free) / 2**30, 2),
    }


def recovery():
    results = []
    for path in ROOT.glob("personal-restic-*/drill.json"):
        drill = json.loads(path.read_text())
        if drill["sqlite_integrity"] == "ok":
            results.append(
                datetime.datetime.fromisoformat(drill["checked_at"]).timestamp()
            )
    return int(max(results)) if results else None


def main():
    report = {"checked": int(time.time()), "admission": "closed"}
    for key, operation in (
        ("monitor", lambda: json.loads((ROOT / ".mini-monitor.json").read_text())),
        ("last_sqlite_drill", recovery),
        ("dokploy", deployments),
        ("host", usage),
    ):
        try:
            report[key] = operation()
        except (
            KeyError,
            OSError,
            ValueError,
            TypeError,
            http.client.HTTPException,
            subprocess.SubprocessError,
        ):
            report[key] = "unavailable"
    if isinstance(report["monitor"], dict):
        report["monitor_stale"] = (
            not 0 <= int(time.time()) - report["monitor"]["checked"] <= 600
        )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
