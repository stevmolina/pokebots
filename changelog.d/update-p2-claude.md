### Added

- With the switch `POKEBOTS_RUNNER=claude`, a running Claude answer and its background work go on
  while Pokebots restarts into an update. The switch is off, so the app works as before.

### Fixed

- With the switch `POKEBOTS_RUNNER`, a browser takeover, a question or a Vault request that is open
  at the restart comes back as one card.
