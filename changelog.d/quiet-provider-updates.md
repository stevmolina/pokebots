### Changed

- A provider update that Pokebots starts by itself and that fails now tries again quietly. Before, each failed provider showed its own error. If updates fail for a full day, one notification names the providers and has a Retry all button.
- Pokebots now downloads two automatic provider updates at a time, not all of them at once.

### Fixed

- A failed automatic provider update is now tried again by itself. Before, it waited until you pressed Retry or restarted Pokebots.
