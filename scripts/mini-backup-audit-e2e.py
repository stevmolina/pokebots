#!/usr/bin/env python3
"""Check the backup batch entry point with disposable instance and Restic fixtures."""

import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def executable(path, contents):
    path.write_text("#!/bin/sh\nset -eu\n" + contents)
    path.chmod(0o700)


def main():
    script = Path(__file__).with_name("mini-backup-audit.py")
    with tempfile.TemporaryDirectory(prefix="mini-backup-audit-") as temporary:
        root = Path(temporary)
        instances = root / "instances"
        store = root / "store"
        credentials = root / "credentials"
        for directory in (instances, store, credentials):
            directory.mkdir()
        for name in ("new", "busy", "missing-key", "healthy"):
            (instances / f"{name}.env").touch()
        now = int(time.time())
        for name, age in (("busy", 20 * 3600), ("healthy", 3600), ("missing-key", 0), ("personal", 0)):
            base = store / name
            (base / "repo").mkdir(parents=True)
            (base / "repo/config").touch()
            (base / "verified.json").write_text(json.dumps([{"id": "a" * 64}]))
            (base / "last-success").write_text(str(now - age))
            if name != "missing-key":
                (credentials / name).touch()

        calls = root / "instance-calls"
        executable(
            instances / "openbot-instance",
            f'printf "%s\\n" "$*" >> "{calls}"\n'
            '[ "$1" = backup ] && [ "$2" = busy ] && [ "$3" = --verify ]\n'
            'exit 1\n',
        )
        restic_calls = root / "restic-calls"
        restic = root / "restic"
        executable(
            restic,
            f'printf "%s\\n" "$2 $3 $6" >> "{restic_calls}"\n'
            '[ "$1" = --no-cache ] && [ "$2" = --repo ] && [ "$4" = --password-file ] && [ "$6" = check ]\n',
        )

        def run(operation, reserve="0"):
            result = subprocess.run(
                [
                    sys.executable, str(script), operation,
                    "--instances", str(instances), "--store", str(store),
                    "--credentials", str(credentials), "--lock", str(root / "batch.lock"),
                    "--restic", str(restic), "--min-free-gib", reserve,
                ],
                check=False,
                capture_output=True,
                text=True,
            )
            assert result.returncode == 1, (operation, result.stdout, result.stderr)
            report = json.loads(result.stdout)
            assert not report["ok"], report
            return report

        audit = run("audit")
        observed = {row["instance"]: row["state"] for row in audit["instances"]}
        assert observed == {
            "busy": "ok",
            "healthy": "ok",
            "missing-key": "password-file-missing",
            "new": "first-backup-missing",
            "personal": "ok",
        }, observed

        maintenance = run("maintain")
        assert {row["instance"]: row["state"] for row in maintenance["instances"]} == observed
        assert {line.split()[-1] for line in restic_calls.read_text().splitlines()} == {"check"}
        assert len(restic_calls.read_text().splitlines()) == 3

        protected = run("friends", reserve=str(2**31))
        assert protected["deferred"] == {"busy": "disk-reserve", "new": "disk-reserve"}
        assert not calls.exists()
        retry = run("friends")
        assert retry["deferred"] == {"busy": "backup-failed-or-busy", "new": "backup-failed-or-busy"}
        assert calls.read_text().splitlines() == ["backup busy --verify", "backup new --verify"]

    report_file = Path(".openbot-build/mini-backup-audit-e2e.json")
    report_file.parent.mkdir(exist_ok=True)
    report_file.write_text(json.dumps({
        "ok": True,
        "first_backup_missing": True,
        "existing_archive_missing_key": True,
        "maintenance_check_only": True,
        "disk_reserve": True,
        "retry_on_busy": True,
    }, indent=2) + "\n")
    print(report_file)


if __name__ == "__main__":
    main()
