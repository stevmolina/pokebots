### Added
- Full-screen update screen (`AppUpdateScreen`) shown when restarting to install an update, with the Pokebots mascot, progress bar, version, and background dismiss option.

### Fixed
- Local macOS custom builds now prefer a trusted code-signing identity (`Developer ID Application` or `Apple Development`) before falling back to an untrusted local certificate, avoiding repeated macOS Keychain PIN prompts after updates.
