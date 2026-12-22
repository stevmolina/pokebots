# Mac checks for the Contabo pilot

Run `python3 scripts/mini-monitor.py` from the trusted operator checkout. This runs the
adjacent Python audit as root over the configured Contabo SSH connection. Review both
files before use. The audit reads catalogs and file metadata. The JSON result contains
counts only. A nonzero exit means at least one check needs attention.

Use `--notify` for an operator Mac with a private backup directory. The script saves the
last result and sends a local notification when alerts change. It checks the public web,
account and Signal services, timer state, batch results, snapshot coverage and the newest
completed Mac copy. The 50 GiB warning gives 2 GiB notice before the friends batch defers.
A running batch has no exit timestamp. Snapshot freshness is checked during the run.
The Mac must be awake and online. Keep the server Slack timer active. This monitor
cannot alert on its own failure or establish a service recovery time.

For a recurring copy, run the following after the initial copy completes. Use the existing
Mac Restic binary and keychain helper. Keep one copy process active at a time.

```sh
scripts/mini-offsite-copy "$HOME/Backups/contabo-pokebots"
```

The script skips work until the initial copy receipt exists. Each new catalog gets its
own generation. A successful generation contains a SQLite drill report. The drill
restores the database and its write-ahead log when present to a temporary Mac directory.
It does not start a server or verify all workspace files. Keep the original receipt,
all completed generations, and the keychain entry. Monitor Mac disk use. There is no
automatic removal. The script covers the personal repository only.
