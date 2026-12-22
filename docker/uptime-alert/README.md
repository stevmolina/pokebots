# Pokebots uptime alert

A timer runs a check script on Contabo every minute. It posts to Slack when a part of Pokebots stops working.

## What it checks

| Check | How | Failure |
| --- | --- | --- |
| Account service | `/health/ready` is ready and `/.well-known/jwks.json` has keys. When `/health/ready` has `ticketKeyId`, the key set must have that `kid`. | Any other result |
| Personal VPS | Status read in container `openbot-openbot-1` (the same read as `openbot-vps-update`) | No answer, or `server` is not `online` |
| Hit Workshop | Same read in container `openbot-hit-workshop` | Same |
| Resorsi VPS | Same read over ssh | Same |

It also reads the update record of Contabo (`installs.log` of `openbot-vps-update`). It posts one message for each new update that kept Personal VPS offline for more than 30 seconds. The updates of the other servers are not covered.

The Resorsi VPS check is skipped, and does not alert, until the key file exists (see Install).
The `onpaice-dev` server is not covered: Contabo has no access to it.

## Alert rules

- A check alerts after 2 failed runs in a row. One Slack message gives the name, the cause and the UTC time of the first failure.
- It does not repeat while the check stays down.
- When the check passes again, one message gives the downtime.
- If Slack does not accept a message, the script tries again on the next run.
- State is in `/var/lib/pokebots-uptime-alert/`, one file for each check.

## Install

1. On Contabo, as root, run `docker/uptime-alert/install.sh`.
2. Put the Slack bot token in `/etc/pokebots-uptime-alert/slack-token`. Mode 0600, owner root. The bot must be in channel `C0C9S6R2NF7`.
3. For the Resorsi VPS: make an ssh key on Contabo (`ssh-keygen -t ed25519 -N '' -f /etc/pokebots-uptime-alert/resorsi-key`). Add the public key to `~ubuntu/.ssh/authorized_keys` on the Resorsi VPS. Limit it with `restrict,command="docker exec openbot-openbot-1 curl -fsS --max-time 5 --unix-socket /run/openbot/control.sock http://localhost/v1/status"`.
4. Run `pokebots-uptime-alert --test`. Two test messages must arrive in Slack.

## Commands

- `pokebots-uptime-alert --dry-run` runs the checks and prints what it would post. It posts nothing and writes no state.
- `pokebots-uptime-alert --test` posts a test alert and a test recovery for a fake check.
- `journalctl -u pokebots-uptime-alert -n 5` shows one line for each run.

Settings go in `/etc/pokebots-uptime-alert/env` as `NAME=value` lines: `ACCOUNT_SERVICE_URL`, `SLACK_CHANNEL`, `SLACK_TOKEN_FILE`, `RESORSI_SSH_TARGET`, `RESORSI_SSH_KEY`, `INSTALLS_LOG`, `SLOW_UPDATE_SECONDS`.

To turn it off: `systemctl disable --now pokebots-uptime-alert.timer`.
