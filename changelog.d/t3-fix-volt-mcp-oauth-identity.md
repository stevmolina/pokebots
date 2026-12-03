### Fixed

- An MCP server that takes a browser sign-in but offers no app registration (such as Volt) refused the sign-in, because the app introduced itself with the shared upstream identity. An app whose account service is its own (Pokebots, or a self-hosted service) now uses that service's own address as the app identity for these servers, and sign-ins already saved with the old identity keep working. **If you run your own account service, update it to this version together with the app, so it answers for its own address.**
