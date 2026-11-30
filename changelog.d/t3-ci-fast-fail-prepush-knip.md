### Changed

- Faster feedback for contributors: a pull request run now stops as soon as lint or the catalog checks fail, and a new `bun run check:prepush` command runs the unused-code check before a push when the change can fail it. Nothing changes for users of the app.
