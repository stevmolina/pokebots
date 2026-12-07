### Changed

- Gemini 4 Live is now the main live voice in the web app, and it is on by default on hosts that serve it (`POKEBOTS_GEMINI_LIVE=1` and a Gemini key). A choice that you saved before stays. It comes first in Account settings → Preferences → Live voice, and it wins over Codex live voice when both are on.
- Gemini Live calls keep an agent result that arrives while you talk and speak it when you are quiet. They no longer drop it.
- Gemini says a short "let me check" while the agent works, keeps replying in the language you speak, and answers a repeated request with the running or finished result instead of starting the agent again. A reply that promises a lookup without starting it is asked to start it.

### Added

- Show call timings: a switch under Live voice shows, under the voice pill, how long each step of a Gemini Live call takes (turn detected, first audio, agent called, agent first text, agent done, answer audio, barge-in stop) and the estimated cost of the call.
