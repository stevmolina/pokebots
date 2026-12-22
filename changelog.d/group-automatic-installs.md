### Changed

- A server that runs from `docker/instances` updates itself about once a day, not after each new build. Clients disconnect less often. Set `OPENBOT_AUTO_UPDATE_HOURS` to change the time.
