### Fixed

- The app tries again sooner after a connection loss. On iPhone, a stalled request for a connection ticket could delay the next attempt by 15 seconds. The app now tries a fresh connection after three seconds while the first request can still finish. **Install the new iPhone build to get this fix.**

### Changed

- The connection report shows where the phone spent time and whether a fresh connection helped. **Update the server too to see the new details in its log.**
