### Changed

- Keep the connection to a joined server through a network drop of up to two minutes, and use it again when the
  network returns. Before, the app closed it after about 20 seconds and made a new one.
- Connect to a waiting server at once when the network returns. Before, the app waited for its next planned try,
  which could be a minute away.
