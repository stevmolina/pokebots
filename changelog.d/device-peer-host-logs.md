### Fixed

- The host writes a log line when a device peer connects, starts ICE recovery, closes, or fails before it signs in. The line uses a short id and no secrets, so reconnects can be counted from the container log.
