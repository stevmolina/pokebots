### Changed

- With "Keep agents running during updates" on, an update that also changes the runner no longer stops the running turns. They end in the runner of the earlier version, new work starts in the new one, and the earlier one then closes. Codex moves to the new runner when it has no work at all.
