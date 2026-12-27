### Fixed

- A server comes online sooner after it updated a provider CLI. Before, the next start checked every new copy again, which took about 10 seconds with several providers installed. The first start after this update can still take that time once. Update the server to this version to get this.
