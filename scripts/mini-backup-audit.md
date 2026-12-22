# Contabo backup batch

Run the inventory check with read permission for the backup catalogs and password file paths.

```sh
sudo python3 /usr/local/sbin/mini-backup-audit.py audit
```

The command emits JSON with `ok`, `instances`, and `deferred`. Each instance has a name
and a state. Instances with a verified backup also include the last verification time and
its age in seconds. The command exits nonzero when an instance has no verified backup,
its verification is at least 24 hours old, or a requested operation fails or is deferred.

The batch uses the existing host lock and instance backup command. That command can
stop and start an idle instance to back up its data. Keep its idle checks active. The
batch returns failure after a failed attempt, so the existing systemd retry rules stay
in effect. An instance with no previous backup stays visible until the first verified
backup succeeds. A missing password file on an existing repository requires the original
file. Preserve the repository while you recover the file.

The friends batch requires at least 48 GiB free before it asks for an instance backup.
This keeps space for the personal updater's approximately 40 GiB rollback mirror.
This check applies before each backup. It does not limit bytes written during a backup.
Keep the backup and updater disk checks active. If space is below the required amount,
the output shows `disk-reserve` for each deferred instance.

Maintenance checks the structure of each initialized Restic repository. It does not run
retention, prune, or restore commands. Keep a separate restore drill outside production.
Watch disk usage while automatic retention is suspended.

## Systemd drop-ins

Install `mini-backup-audit.py` at `/usr/local/sbin/mini-backup-audit.py` with root ownership
and mode 0755. Keep the existing unit files and timers. Add
`/etc/systemd/system/poke-backup-friends.service.d/batch.conf` with this content.

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/python3 /usr/local/sbin/mini-backup-audit.py friends
```

Add `/etc/systemd/system/poke-backup-maintain.service.d/batch.conf` with this content.

```ini
[Service]
ExecStart=
ExecStart=/usr/bin/python3 /usr/local/sbin/mini-backup-audit.py maintain
```

Use `systemctl daemon-reload`, then check `systemctl show -p ExecStart` for each service.
Run `audit` first. Let the existing timers start the next backup and maintenance runs.
Check the journal and the next audit results. To remove the change, disable these two
drop-ins and run `systemctl daemon-reload`. The original maintenance command applies
retention. Keep the maintenance timer stopped if you must continue to preserve all archives
after you disable its drop-in.

## Disposable check

```sh
python3 scripts/mini-backup-audit-e2e.py
```

The fixture uses temporary catalogs, files, and commands to check missing first backups,
missing password files, calls to maintenance, the disk reserve, and retry status. The JSON
report goes to `.openbot-build/mini-backup-audit-e2e.json`.
