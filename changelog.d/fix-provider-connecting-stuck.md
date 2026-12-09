### Fixed

- Stop a provider from staying on "Connecting" in the web app after its sign-in ended on the server. The page now drops a late status answer and reads the status again while a provider connects, so no reload is needed.
