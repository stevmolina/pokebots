### Changed

- Pokebots and the official OpenBot app are now fully apart on one computer. Pokebots moves the
  folders of its own agents to `~/Pokebots` and copies the shared folder there. Your other files stay
  in `~/OpenBot`, unchanged. Paths that you saved still open.
- `openbot://` links open the official OpenBot app when it is installed. Without it, they open
  Pokebots.

### Fixed

- Pokebots no longer takes the data of the official OpenBot app on its first start.
