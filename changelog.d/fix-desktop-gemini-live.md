### Fixed

- The desktop app now uses Gemini 4 Live for voice when the host of the chat serves it, as the web app does.
  Gemini answers ordinary talk, such as "Say hello", itself and gives only explicit agent work to the agent.
  Before, the desktop app always used Codex live voice, which sends every request to the agent. Turn Gemini
  4 Live and its call timings on or off in Settings > Voice. The host needs `POKEBOTS_GEMINI_LIVE=1` and
  `GEMINI_API_KEY`; a joined server serves it to its owner only.
