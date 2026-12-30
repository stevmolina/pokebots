### Added

- Set per-bot guest permissions in shared rooms under Your bots, with a room default and individual overrides (`Use default`, `Ask, and bots decide`, `Give tasks`, `No access`) that persist independently and can reset to inherit.

### Changed

- Clarify in Your bots that guest permission settings apply only to your own bots in that room, and show the tools warning only when at least one bot effectively allows tasks.
- Enforce per-bot guest permissions server-side across mentions, handoffs, queued and resumed tasks, approvals, and revocation. Joined servers require the new server version for per-bot overrides.
