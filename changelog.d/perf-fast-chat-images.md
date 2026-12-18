### Fixed

- Chat pictures on a joined server open from a small copy instead of the full file. Before, each PNG or JPEG in a thread downloaded at full size, one or two at a time, and the server re-read the whole file to check it on every request. A screen of screenshots could sit on blank boxes for a long time.
- Pasting or attaching a picture on a joined server shows a local thumbnail at once, while the file uploads. The web app no longer turns the file into a Base64 string before that upload.

### Changed

- Image previews now include WebP, and an opaque PNG skips the extra pixel scan that looked for transparency.
