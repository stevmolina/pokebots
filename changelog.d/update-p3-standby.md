### Changed

- A server in Docker does not start when another container uses the same data folder. It waits 90
  seconds, then stops with a message.
