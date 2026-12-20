### Fixed

- A worker that used a different provider from its agent could stop before it finished. Idle cleanup now keeps each provider running while a thread starts or works.
