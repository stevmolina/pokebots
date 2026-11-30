### Added

- Keeper can connect a machine with a Keeper Secrets Manager one-time access token. The Mac that signed in to Keeper makes the shared folder "Shared with Pokebots", the Secrets Manager application "Pokebots" that reads it, and one token per machine. A machine reads only that folder, keeps no master password or account session, and can be removed alone. This needs the Keeper Secrets Manager add-on.

### Changed

- A new Keeper sign-in makes a shared folder instead of a private folder. An existing private folder keeps working.

### Fixed

- The Keeper sign-in time limit now counts from the last step, so a slow device approval leaves time for the two-step code.
