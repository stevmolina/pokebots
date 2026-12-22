#!/usr/bin/env python3
"""Prove that a local Restic generation can restore the personal SQLite database."""

import argparse
from contextlib import closing
import datetime
import json
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path, PurePosixPath


def run_drill(args):
    started = time.monotonic()
    catalog = json.loads((args.generation / "verified.json").read_text())
    snapshot = max(
        catalog,
        key=lambda entry: datetime.datetime.fromisoformat(entry["time"].replace("Z", "+00:00")),
    )
    if not re.fullmatch(r"[a-f0-9]{64}", snapshot["id"]):
        raise ValueError("invalid verified snapshot ID")

    restic = [
        args.restic,
        "--no-lock",
        "--no-cache",
        "--repo",
        str(args.generation / "repo"),
        "--password-command",
        args.password_command,
    ]
    listing = subprocess.run(
        [*restic, "ls", "--json", snapshot["id"]],
        check=True,
        capture_output=True,
        text=True,
    )
    nodes = [json.loads(line) for line in listing.stdout.splitlines()]
    files = {node["path"]: node for node in nodes if node.get("type") == "file"}
    databases = [path for path in files if PurePosixPath(path).name == "openbot.db"]
    if len(databases) != 1:
        raise ValueError("expected one personal SQLite database in the snapshot")
    database = databases[0]
    path = PurePosixPath(database)
    if not path.is_absolute() or ".." in path.parts or re.search(r"[*?\[\]\\]", database):
        raise ValueError("the database path cannot be selected safely")
    members = [name for name in (database, database + "-wal") if name in files]
    required_bytes = sum(files[name]["size"] for name in members)
    if shutil.disk_usage(args.scratch).free < required_bytes * 2 + 1024**3:
        raise ValueError("insufficient space for the isolated database restore")

    with tempfile.TemporaryDirectory(prefix="mini-offsite-", dir=args.scratch.resolve()) as target:
        restore = [*restic, "restore", snapshot["id"], "--target", target, "--verify"]
        for member in members:
            restore.extend(["--include", member])
        subprocess.run(restore, check=True, capture_output=True)
        restored = Path(target).joinpath(*path.parts[1:])
        uri = restored.as_uri() + "?mode=ro"
        if len(members) == 1:
            uri += "&immutable=1"
        with closing(sqlite3.connect(uri, uri=True)) as connection:
            results = connection.execute("PRAGMA integrity_check").fetchall()
            schema_count = connection.execute(
                "SELECT count(*) FROM sqlite_master WHERE type='table'"
            ).fetchone()[0]
        if results != [("ok",)] or not schema_count:
            raise ValueError("the restored database failed integrity or schema checks")

    return {
        "snapshot_time": snapshot["time"],
        "checked_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "restored_bytes": required_bytes,
        "sqlite_integrity": "ok",
        "elapsed_seconds": round(time.monotonic() - started, 2),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("generation", type=Path)
    parser.add_argument("scratch", type=Path)
    parser.add_argument("--restic", required=True)
    parser.add_argument("--password-command", required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(run_drill(args)))
    except subprocess.CalledProcessError as error:
        parser.exit(1, f"Restic operation failed with exit status {error.returncode}\n")
    except (KeyError, OSError, sqlite3.Error, ValueError):
        parser.exit(1, "The local catalog or isolated SQLite restore failed validation\n")


if __name__ == "__main__":
    main()
