### Changed

- Pokebots custom build on macOS: GitHub now builds the app for each commit of `main`. The update job on the Mac downloads it, signs it with the same local certificate and offers it. The Mac builds the app itself only when GitHub has no build, no free machine for 45 minutes, or no download.
