### Changed

- Moved large remote reads such as conversation history, model lists, search, analytics, and storage reports onto a separate connection channel when supported so fast actions like sending messages or checking status no longer wait behind them.
- Filtered private, link-local, loopback, and local network addresses from relayed connection negotiation so remote relay connections do not stall retrying disallowed addresses while keeping local and Tailscale direct connections working.
