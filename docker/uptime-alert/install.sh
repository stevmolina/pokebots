#!/bin/bash
# Installs the uptime alert on Contabo. Run as root. Safe to run again.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Run as root." >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
install -d -m 0700 /etc/pokebots-uptime-alert /var/lib/pokebots-uptime-alert
install -m 0755 "$here/pokebots-uptime-alert" /usr/local/sbin/pokebots-uptime-alert
install -m 0644 "$here/pokebots-uptime-alert.service" /etc/systemd/system/pokebots-uptime-alert.service
install -m 0644 "$here/pokebots-uptime-alert.timer" /etc/systemd/system/pokebots-uptime-alert.timer
systemctl daemon-reload
systemctl enable --now pokebots-uptime-alert.timer
[ -s /etc/pokebots-uptime-alert/slack-token ] ||
  echo "Missing /etc/pokebots-uptime-alert/slack-token (root only, mode 0600). Alerts fail until it exists." >&2
[ -e /etc/pokebots-uptime-alert/resorsi-key ] ||
  echo "No /etc/pokebots-uptime-alert/resorsi-key: the Resorsi VPS check is skipped. See README.md." >&2
echo "Installed. Test delivery with: pokebots-uptime-alert --test"
