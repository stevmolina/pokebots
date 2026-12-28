### Fixed

- Background subagents and commands of a Claude agent stay alive when Second Brain, Rooms or Agent
  Computer is unavailable for a short time, or when tools are added. A sign-out, an account switch,
  a removed grant and a removed or turned-off MCP server still stop them at once. The server must
  also be on this version.
