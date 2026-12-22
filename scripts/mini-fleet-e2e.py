#!/usr/bin/env python3
"""Exercise the operator CLI with synthetic tenants in a unique lab."""

import json
import subprocess
import sys
import time
import uuid
from pathlib import Path

script = Path(__file__).with_name("mini-fleet.py")
lab = "test-" + uuid.uuid4().hex[:12]
root = script.resolve().parents[1] / ".openbot-build/mini-labs" / lab
command = [sys.executable, str(script), "--lab", lab]


def run(*args):
    return subprocess.check_output([*command, *args], text=True)


def state():
    return json.loads((root / "fleet.json").read_text())


run("register", "one", "4", "2", "15", "100")
run("register", "two", "2", "1", "5", "100")
run("onboard", "first", "stable")
original = root / state()["tenants"]["first"]["volume"]
(original / "sample").write_bytes(bytes(range(256)))
run("migrate", "first", "two")
copy = root / state()["tenants"]["first"]["volume"]
assert (
    copy != original
    and (copy / "sample").read_bytes() == (original / "sample").read_bytes()
)
run("stage", "first", "next")
assert state()["tenants"]["first"]["release"] == "stable"
run("promote", "first")
assert state()["tenants"]["first"]["release"] == "next"
run("rollback", "first")
assert state()["tenants"]["first"]["release"] == "stable"
run("invoice", "first", "2026-01-01", "100")
run("invoice", "first", "2026-01-01", "100")
run("simulate", "first", "2026-01-01", "declined")
run("simulate", "first", "2026-01-01", "paid")
run("simulate", "first", "2026-01-01", "paid")
run("simulate", "first", "2026-01-01", "refunded")
assert state()["tenants"]["first"]["invoices"] == {
    "2026-01": {"cents": 100, "state": "refunded"}
}
run("cancel", "first")
assert state()["tenants"]["first"]["billing"] == "canceled"
start = time.monotonic()
jobs = [
    subprocess.Popen(
        [*command, "onboard", f"trial-{i}", "stable"], stderr=subprocess.PIPE, text=True
    )
    for i in range(6)
]
results = [(job.communicate(timeout=15)[1].strip(), job.returncode) for job in jobs]
assert results.count(("", 0)) == 2 and results.count(("No capacity", 1)) == 4
assert len(state()["tenants"]) == 3
report = {
    "concurrent_requests": len(jobs),
    "admitted": 2,
    "refused": 4,
    "seconds": round(time.monotonic() - start, 3),
    "copy_verified": True,
    "release_record_rollback": True,
    "cancellation": True,
    "invoice_retry_and_refund": True,
}
(root / "report.json").write_text(json.dumps(report))
print(run("dashboard"))
print(root / "report.json")
