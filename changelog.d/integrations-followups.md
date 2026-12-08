### Fixed

- The Brain, Rooms and Computer chips of a finished turn now stay in sight above the answer. Before, they showed only on hover.
- A Rooms chip shows the room name, or "Posted in room" when the agent gave only the room id. It no longer shows ids such as `r_71zrs7cv5b`.
- New chips for Agent Computer: "Checked computers" and "Started computer".
- Agents now know that Agent Computer is the user's cloud computer, not local Computer Use.
- A chat that failed to load before sign-in loads again after sign-in.
- `bun run dev` with a non-local `OPENBOT_AUTH_API_URL` starts without a development sign-in role.
