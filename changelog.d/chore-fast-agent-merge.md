### Changed

- Pull requests no longer wait to be up to date with the main branch before they merge. Each E2E test runs once more after a failure, and a merge that turns the main branch red gets a revert pull request on its own.
