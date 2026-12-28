### Fixed

- Update starts at once. An update that you ask for no longer waits for working agents. The restart
  begins when the update is downloaded and prepared, and the stopped turns continue after it. A file
  transfer still holds the restart.
- Agents continue after you install an update with the button in the desktop app.

### Changed

- Automatic updates wait for all work, with no time limit, and no longer stop busy agents. On a Mac
  they also wait until you do not use it. A joined server must also be on the new version.
