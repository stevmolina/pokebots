### Changed

- A headless runner now updates by itself when its server gets a new version. It waits until its work ends. A runner that was off updates when it connects again. If a version does not start, the runner goes back to the previous one, and the Updates list shows the reason after the server tried three times. Set `POKEBOTS_RUNNER_AUTO_UPDATE=0` on the server to update only with the button.
