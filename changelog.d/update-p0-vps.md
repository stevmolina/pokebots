### Fixed

- A server in a container no longer stays offline for minutes when you install an update while its host downloads another one or makes a backup copy.
- A server in a container starts again when an update install fails or is stopped in the middle. When there is nothing to install, it starts again at once.
- A server host with several instances now prepares an install while the server still works, as a single VPS server does.
- Two update scripts on one server host that delete old images at the same time no longer report an error.

- To get these fixes, the person who runs the server host must run `openbot-vps-update setup`, or `openbot-instance setup` for a host with several instances.
