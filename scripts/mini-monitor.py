#!/usr/bin/env python3
"""Run on the operator Mac. No credentials or tenant names in reports."""
import argparse
import json
from collections import Counter
import os
from pathlib import Path
import subprocess
import time

ROOT = Path.home() / "Backups/contabo-pokebots"
CHECKS = {
    "account": "https://api.pokebots.xyz/health/ready",
    "signal": "https://signal.pokebots.xyz/health/ready",
    "web": "https://app.pokebots.xyz/app",
}
# Read only aggregate metrics. Do not copy logs, keys or repository contents.
PROBE = """
set -eu
df -B1 --output=avail / | tail -1
for job in personal friends maintain; do
  unit=poke-backup-$job
  systemctl is-active "$unit.timer" || true
  systemctl show -p ActiveState --value "$unit.service"
  systemctl show -p Result --value "$unit.service"
  date -d "$(systemctl show -p ExecMainExitTimestamp --value "$unit.service" | grep . || echo @0)" +%s
done
sudo -n /usr/bin/python3 - audit || test $? = 1
"""


def run(*args, timeout=25, stdin=None):
    return subprocess.check_output(args, input=stdin, stderr=subprocess.DEVNULL, timeout=timeout, text=True)


def check():
    now = int(time.time())
    metrics = {"checked": now}
    errors = []
    for name, url in CHECKS.items():
        try:
            data = run("curl", "-qfsS", "--max-time", "20", "--max-filesize", "1048576", url)
            if name == "web":
                ok = "<html" in data.lower()
            else:
                obj = json.loads(data)
                ok = isinstance(obj, dict) and (obj.get("ready") is True or obj.get("status") == "ready")
        except (OSError, subprocess.SubprocessError, ValueError):
            ok = False
        metrics[name] = ok
        if not ok:
            errors.append(name)
    try:
        lines = iter(run("ssh", "-o", "ProxyJump=none", "-o", "BatchMode=yes",
                         "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
                         "contabo", PROBE, timeout=100, stdin=Path(__file__).with_name("mini-backup-audit.py").read_text()).splitlines())
        free = int(next(lines))
        metrics["free_gib"] = round(free / 2**30, 1)
        if free < 50 * 2**30:
            errors.append("rollback reserve")
        for job in ("personal", "friends", "maintain"):
            active, state, result, stamp = next(lines), next(lines), next(lines), int(next(lines))
            metrics[job] = {"state": state, "result": result, "exit": stamp}
            if active != "active" or result != "success" or (state != "activating" and not 0 <= now - stamp <= 86400):
                errors.append(job)
        audit = json.loads(next(lines))
        metrics["backups"] = Counter(row["state"] for row in audit["instances"])
        if not audit["ok"]:
            errors.append("snapshot coverage")
    except (OSError, subprocess.SubprocessError, ValueError, StopIteration, KeyError, TypeError):
        errors.append("server heartbeat")
    try:
        stamp = max(int(p.read_text()) for p in ROOT.glob("personal-restic-*/last-success"))
    except (OSError, ValueError):
        stamp = 0
    metrics["offsite_source"] = stamp
    if not 0 <= now - stamp <= 86400:
        errors.append("personal offsite")
    metrics["alerts"] = errors
    return metrics


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--notify", action="store_true", help="Send a local Mac notification on change")
    args = parser.parse_args()
    os.umask(0o077)
    report = check()
    print(json.dumps(report))
    if args.notify:
        path = ROOT / ".mini-monitor.json"
        prior = json.loads(path.read_text()) if path.exists() else {}
        if prior.get("alerts", []) != report["alerts"]:
            # All alert labels are fixed above.
            message = ", ".join(report["alerts"]) or "Checks recovered"
            run("osascript", "-e", f'display notification "{message}" with title "Pokebots backups and uptime"')
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(report))
        tmp.replace(path)
    raise SystemExit(int(bool(report["alerts"])))
