# Offline fleet rehearsal

Use synthetic IDs only. A lab lives in the operator's ignored build directory.
The CLI has no network listener, billing API, or production control path.

```sh
python3 scripts/mini-fleet-e2e.py
```

The test creates two host records and six simultaneous trial requests. It verifies
that only the two remaining slots are assigned. It copies flat test files between
local directories, checks their bytes, and keeps the original. It stages, promotes
and rolls back a release record. It cancels a free trial and keeps its data and
reservation. The report location is printed after the operator dashboard.

For a manual run, use a new lab name.

```sh
mini() { python3 scripts/mini-fleet.py --lab pilot "$@"; }
mini register east 4 2 15 100
mini register west 2 1 5 100
mini onboard trial stable
mini migrate trial west
mini stage trial next
mini promote trial
mini rollback trial
mini cancel trial
mini dashboard
```

The four registration values are available RAM in GB, CPU slots, disk in GB,
and monthly cost in cents. Use synthetic costs. Subtract system and recovery
reserves before registration. One slot reserves 2 GB of RAM, one CPU and 5 GB
of disk. Retained copies consume a disk slot. Trial charges stay at zero.

These operations change local records only. Do not infer host capacity, running
image health, or payment behavior from this test. A connected pilot still needs
verified tenant isolation, trusted wake events, fencing of the old host, a full
restore, application readiness checks and a payment provider sandbox. Keep public
signup disabled pending a commercial rights review.

## Payment rehearsal

Before cancellation, use `mini invoice trial 2026-01-01 100` and
`mini simulate trial 2026-01-01 declined`. Repeat with `paid` and then `refunded`.
A tenant has at most one simulated invoice per month. Repeating an amount is safe.
A conflicting amount or a payment after a refund fails. No payment credentials are read.

## Live read-only operator report

Run `doppler run -p contabo-vps -c prd -- python3 scripts/mini-admin.py` on the operator
Mac. This command checks Dokploy deployment states, host resource use and the latest
monitor and restore reports. It uses a fixed HTTPS endpoint and SSH alias. A missing
drill is reported as null. A stale or unavailable check cannot establish readiness.
The command does not register the host or place tenants.
