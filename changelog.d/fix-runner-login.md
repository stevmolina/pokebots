### Fixed

- Use Gemini on a headless runner with its own Antigravity sign-in. Previously, the runner
  only offered Claude and Codex. **Update the runner and set OPENBOT_ANTIGRAVITY_PATH to the full path of the agy command.**
- Sign in from a failed chat message on desktop or web, or move the chat home if the selected
  machine cannot run the model. Previously, you had to find these actions elsewhere.
