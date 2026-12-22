#!/usr/bin/env python3
"""Run the Contabo backup batch and report verified snapshot freshness."""

import argparse
import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

GIB = 2**30
RPO_SECONDS = 24 * 60 * 60
REFRESH_SECONDS = 18 * 60 * 60
INSTANCE_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,23}")
SNAPSHOT_ID = re.compile(r"[0-9a-f]{64}")


def read_status(store, credentials, name, now):
    base = store / name
    repo = base / "repo"
    catalog = base / "verified.json"
    if not (repo / "config").is_file():
        if repo.exists() or catalog.exists():
            return {"state": "repository-incomplete"}
        return {"state": "first-backup-missing"}
    if not (credentials / name).is_file():
        return {"state": "password-file-missing"}
    try:
        verified = json.loads(catalog.read_text())
        if not isinstance(verified, list) or not verified:
            return {"state": "verification-missing"}
        if not SNAPSHOT_ID.fullmatch(verified[-1]["id"]):
            return {"state": "verification-missing"}
        last = int((base / "last-success").read_text())
    except (OSError, ValueError, KeyError, TypeError):
        return {"state": "verification-missing"}
    if not 0 < last <= now:
        return {"state": "verification-missing"}
    age = now - last
    return {
        "state": "ok" if age < RPO_SECONDS else "stale",
        "age_seconds": age,
        "last_verified_at_epoch": last,
    }


def check_repository(restic, store, credentials, name):
    result = subprocess.run(
        [
            restic, "--no-cache", "--repo", str(store / name / "repo"),
            "--password-file", str(credentials / name), "check",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    return result.returncode == 0


def report(rows, deferred=None):
    ok = not deferred and bool(rows) and all(row["state"] == "ok" for row in rows)
    print(json.dumps({"ok": ok, "instances": rows, "deferred": deferred or {}}, sort_keys=True))
    return 0 if ok else 1


def run_batch(args, friends):
    if args.operation == "audit":
        return report([
            {"instance": name, **read_status(args.store, args.credentials, name, int(time.time()))}
            for name in [*friends, "personal"]
        ])
    if args.operation == "maintain":
        rows = []
        for name in [*friends, "personal"]:
            status = read_status(args.store, args.credentials, name, int(time.time()))
            if status["state"] in {"ok", "stale", "verification-missing"}:
                if not check_repository(args.restic, args.store, args.credentials, name):
                    status["state"] = "repository-check-failed"
            rows.append({"instance": name, **status})
        return report(rows)
    deferred = {}
    for name in friends:
        status = read_status(args.store, args.credentials, name, int(time.time()))
        if status.get("age_seconds", REFRESH_SECONDS) < REFRESH_SECONDS:
            continue
        if status["state"] in {"password-file-missing", "repository-incomplete"}:
            continue
        if shutil.disk_usage(args.store).free < args.min_free_gib * GIB:
            deferred[name] = "disk-reserve"
            continue
        result = subprocess.run(
            [str(args.instances / "openbot-instance"), "backup", name, "--verify"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        if result.returncode:
            deferred[name] = "backup-failed-or-busy"
    return report([
        {"instance": name, **read_status(args.store, args.credentials, name, int(time.time()))}
        for name in friends
    ], deferred)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("audit", "friends", "maintain"))
    parser.add_argument("--instances", type=Path, default=Path("/srv/stacks/openbot-friends/docker/instances"))
    parser.add_argument("--store", type=Path, default=Path("/srv/poke-snapshots"))
    parser.add_argument("--credentials", type=Path, default=Path("/etc/poke-snapshots"))
    parser.add_argument("--lock", type=Path, default=Path("/run/poke-batch.lock"))
    parser.add_argument("--restic", default="/usr/bin/restic")
    parser.add_argument("--min-free-gib", type=int, default=48)
    args = parser.parse_args()

    if args.min_free_gib < 0:
        parser.error("--min-free-gib must be zero or greater")
    friends = sorted(file.stem for file in args.instances.glob("*.env") if file.is_file())
    if not friends or "personal" in friends or any(not INSTANCE_NAME.fullmatch(name) for name in friends):
        print("Instance list is missing or invalid.", file=sys.stderr)
        return 1
    if args.operation == "audit":
        return run_batch(args, friends)
    with args.lock.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("A backup batch is running.", file=sys.stderr)
            return 75
        return run_batch(args, friends)


if __name__ == "__main__":
    sys.exit(main())
