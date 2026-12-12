### Fixed

- A side chat that runs on its own model now moves to the agent's next backup model when that model hits its usage limit, and adds a note in the chat. Before, it stopped with "You've hit your limit" even when the agent had backup models.
- A usage limit is now remembered over a restart. Before, a restart sent agents back to the model that had run out.

### Changed

- A new agent now gets backup models: the default model of each other ready plan provider (Codex, Claude, Grok, Antigravity), switching without asking. Existing agents keep their settings.
