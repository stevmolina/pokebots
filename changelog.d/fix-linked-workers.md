### Fixed

- Keep a side thread in Working while its background tasks are queued or running. Previously, the thread could move to Done as soon as the agent finished its reply.
