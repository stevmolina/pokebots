#!/usr/bin/env python3
"""Operator-only controller for disposable, offline Mini fleet rehearsals."""

import argparse
import datetime
import fcntl
import filecmp
import json
import os
import re
import shutil
import tempfile
import time
from pathlib import Path


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def name(value):
    require(re.fullmatch(r"[a-z][a-z0-9-]{0,31}", value), "Invalid lab ID")
    return value


def positive(value):
    number = int(value)
    require(0 < number <= 1000000, "Value outside lab limits")
    return number


def parse():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lab", type=name, required=True)
    commands = parser.add_subparsers(dest="action", required=True)
    register = commands.add_parser("register")
    register.add_argument("host", type=name)
    for field in ("ram_gb", "cpu", "disk_gb", "monthly_cents"):
        register.add_argument(field, type=positive)
    for action in ("onboard", "migrate", "rollback", "stage", "promote", "cancel"):
        sub = commands.add_parser(action)
        sub.add_argument("tenant", type=name)
        if action == "migrate":
            sub.add_argument("host", type=name)
        if action in ("stage", "onboard"):
            sub.add_argument("release", type=name)
    invoice = commands.add_parser("invoice")
    invoice.add_argument("tenant", type=name)
    invoice.add_argument("period", type=datetime.date.fromisoformat)
    invoice.add_argument("cents", type=positive)
    payment = commands.add_parser("simulate")
    payment.add_argument("tenant", type=name)
    payment.add_argument("period", type=datetime.date.fromisoformat)
    payment.add_argument("result", choices=("declined", "paid", "refunded"))
    commands.add_parser("dashboard")
    return parser.parse_args()


def slots(state, host):
    limits = state["hosts"][host]
    # Registration describes the usable budget after system and rollback reserves.
    capacity = min(limits["ram_gb"] // 2, limits["cpu"], limits["disk_gb"] // 5)
    used = sum(t["host"] == host for t in state["tenants"].values())
    retained = sum(copy["host"] == host for copy in state["copies"])
    return min(capacity - used, limits["disk_gb"] // 5 - used - retained)


def change(root, state, args):
    hosts, tenants = state["hosts"], state["tenants"]
    if args.action == "register":
        require(args.host not in hosts, "Host already registered")
        hosts[args.host] = {
            k: getattr(args, k) for k in ("ram_gb", "cpu", "disk_gb", "monthly_cents")
        }
        return
    if args.action == "onboard":
        require(args.tenant not in tenants, "Tenant already exists")
        require(hosts, "No registered hosts")
        host = max(hosts, key=lambda h: slots(state, h))
        require(slots(state, host) > 0, "No capacity")
        location = Path(tempfile.mkdtemp(dir=root, prefix=host + "-"))
        (location / "identity").write_text(args.tenant)
        tenants[args.tenant] = {
            "host": host,
            "volume": location.name,
            "release": args.release,
            "billing": "trial",
            "created": int(time.time()),
        }
        return
    require(args.tenant in tenants, "Unknown tenant")
    tenant = tenants[args.tenant]
    if args.action == "migrate":
        require(
            args.host in hosts and args.host != tenant["host"], "Invalid destination"
        )
        require(slots(state, args.host) > 0, "No capacity")
        source = root / tenant["volume"]
        require(
            all(p.is_file() and not p.is_symlink() for p in source.iterdir()),
            "Only flat lab files supported",
        )
        size = sum(p.stat().st_size for p in source.iterdir())
        require(
            size <= 5000000000 and shutil.disk_usage(root).free > size + 2**30,
            "Insufficient space",
        )
        target = Path(tempfile.mkdtemp(dir=root, prefix=args.host + "-"))
        for item in source.iterdir():
            shutil.copy2(item, target)
        left = sorted(p.name for p in source.iterdir())
        require(
            left == sorted(p.name for p in target.iterdir())
            and filecmp.cmpfiles(source, target, left, shallow=False) == (left, [], []),
            "Copy mismatch",
        )
        state["copies"].append({"host": tenant["host"], "volume": source.name})
        tenant.update(host=args.host, volume=target.name)
    elif args.action == "stage":
        require(
            "candidate" not in tenant and args.release != tenant["release"],
            "Invalid candidate",
        )
        tenant["candidate"] = args.release
    elif args.action == "promote":
        require("candidate" in tenant, "No staged release")
        require(
            (root / tenant["volume"] / "identity").read_text() == args.tenant,
            "Identity mismatch",
        )
        tenant.update(previous=tenant["release"], release=tenant.pop("candidate"))
    elif args.action == "rollback":
        if "candidate" in tenant:
            tenant.pop("candidate")
        else:
            require("previous" in tenant, "No previous release")
            tenant["release"] = tenant.pop("previous")
    elif args.action in ("invoice", "simulate"):
        period = args.period.strftime("%Y-%m")
        invoices = tenant.setdefault("invoices", {})
        if args.action == "invoice":
            require(tenant["billing"] != "canceled", "Trial canceled")
            invoice = invoices.setdefault(
                period, {"cents": args.cents, "state": "open"}
            )
            require(invoice["cents"] == args.cents, "Invoice amount conflict")
        else:
            require(period in invoices, "Unknown invoice")
            invoice = invoices[period]
            transitions = {
                "open": ("declined", "paid"),
                "declined": ("paid",),
                "paid": ("refunded",),
                "refunded": (),
            }
            require(
                args.result == invoice["state"]
                or args.result in transitions[invoice["state"]],
                "Invalid payment transition",
            )
            invoice["state"] = args.result
    elif args.action == "cancel":
        tenant["billing"] = "canceled"


def dashboard(root, state):
    print("OFFLINE LAB    No payment or live deployment")
    for host, limits in state["hosts"].items():
        print(
            host,
            "free slots",
            slots(state, host),
            "monthly cost (cents)",
            limits["monthly_cents"],
        )
    for key, tenant in state["tenants"].items():
        volume = root / tenant["volume"]
        ok = (volume / "identity").is_file() and (
            volume / "identity"
        ).read_text() == key
        used = sum(p.stat().st_size for p in volume.iterdir()) if volume.exists() else 0
        print(
            key,
            tenant["host"],
            tenant["release"],
            "candidate",
            tenant.get("candidate", "-"),
            "identity",
            "ok" if ok else "FAILED",
            "bytes",
            used,
            tenant["billing"],
            "simulated balance (cents)",
            sum(
                row["cents"]
                for row in tenant.get("invoices", {}).values()
                if row["state"] in ("open", "declined")
            ),
        )
    print("Retained copies", len(state["copies"]))
    for event in state["audit"][-10:]:
        print(event["at"], event["action"], event["target"])
    path = Path.home() / "Backups/contabo-pokebots/.mini-monitor.json"
    if path.exists():
        monitor = json.loads(path.read_text())
        print(
            "Contabo read-only report age (seconds)",
            int(time.time()) - monitor["checked"],
        )
        print(
            "Backup coverage",
            monitor.get("backups", "unknown"),
            "alerts",
            monitor["alerts"],
        )


def main():
    args = parse()
    os.umask(0o077)
    root = Path(__file__).resolve().parents[1] / ".openbot-build/mini-labs" / args.lab
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = root / "fleet.json"
        state = (
            json.loads(path.read_text())
            if path.exists()
            else {"hosts": {}, "tenants": {}, "copies": [], "audit": []}
        )
        if args.action == "dashboard":
            dashboard(root, state)
            return
        change(root, state, args)
        state["audit"].append(
            {
                "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "action": args.action,
                "target": getattr(args, "tenant", None) or args.host,
            }
        )
        tmp = path.with_suffix(".pending")
        tmp.write_text(json.dumps(state))
        tmp.replace(path)


if __name__ == "__main__":
    main()
