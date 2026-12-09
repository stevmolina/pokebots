### Fixed

- A staged server update no longer copies the data volume to its backup mirror on every check. The copy runs once when the mirror is missing or older than 6 hours, and once more when you press Install if the mirror is older than 10 minutes. The copy while the server runs yields the disk to the server. The copy after the server stops stays at normal speed.
