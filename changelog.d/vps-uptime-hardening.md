### Fixed

- The account service keeps signing server tickets when an optional Slack or Discord key is wrong. Before, one wrong optional key made every server look offline. Now only that Slack or Discord feature turns off, and the service checks its ticket signing key when it starts.
