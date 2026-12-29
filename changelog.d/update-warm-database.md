### Changed

- An update of a Docker server reads the database into memory before the restart, so the agents come
  back sooner on a server with many messages.
