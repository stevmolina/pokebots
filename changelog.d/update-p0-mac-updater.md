### Fixed

- The Mac app installs an update faster. The new app tells the update job when it has started, so the job does not wait 20 seconds. The job copies the app without extra disk use and checks its signature less often.
- A click on Restart is not lost when a newer build becomes ready at the same moment, or when the update job is still closing. Pokebots asks the job again before it says that a restart is necessary.
- A pull request title with a backslash or a quote no longer breaks the update status.
- A change to documentation or to the mobile app only no longer makes your Mac build the app itself.
- A new build of the same version updates the provider command-line tools at start at most once a day.
