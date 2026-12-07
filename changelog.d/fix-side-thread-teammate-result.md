### Fixed

- When an agent asks a teammate in a new side thread and waits for a reply, the teammate's answer now comes back even when the teammate does not send it with `send_message`. Before, the answer stayed in the teammate's side thread and the asking agent never got it.
