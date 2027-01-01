## Linked issue

<!-- `Closes #123`. A new feature or a change to how Pokebots works needs an issue with the `approved` label first: see https://github.com/nightly-labs/openbot/blob/main/CONTRIBUTING.md#what-you-can-send -->

## Type of change

- [ ] Bug fix
- [ ] Small improvement or alignment, with no change to how a feature works
- [ ] New provider, MCP app, or connector
- [ ] Translation or documentation
- [ ] New feature or change to existing behavior (needs an approved issue)

## What changed

<!-- Describe the user-visible outcome and why this is the smallest useful change. -->

<!-- Changed a service (provider, host, credential or deployment)? Update docs/services.md. If CI asks for it and the page needs no change, add this line outside of a comment: Service docs: not needed - <reason> -->

## Verification

- [ ] Narrow checks for what changed: `bun run check:paths <paths>`, a targeted `tsc`, and the affected test files — CI owns the full suite
- [ ] Surfaces touched are named under "What changed": renderer, mobile, `apps/auth-api`, the three `--pokebots-*` palettes, IPC contracts and `mock-pokebots.ts`, reverse states, migrations, documentation
- [ ] A feature for agents, chats, channels, routines or server settings also works on a joined server (desktop, `openbot.run/app`, mobile when it fits a phone), or "What changed" says why it is local only
- [ ] Phone app: "What changed" says "done", "not needed because ..." or "follow-up: #...". A change of `apps/mobile` names the device that checked it, or says that no device did
- [ ] Relevant manual smoke test completed, or not applicable
- [ ] No credentials, private data, generated output, or real user files are included

## Failure modes

<!-- Remove this section unless the PR adds or changes a vitest file. Write the list before the code: one line per way the system can fail, with the test that covers it. -->

- 

## Risk and security impact

<!-- Note changes to permissions, IPC, filesystem access, persistence, browser behavior, or network access. Write "None" when not applicable. -->

## Screenshots

<!-- Include before/after screenshots for visual changes. Remove this section when not applicable. -->

## Approvability

<!-- Remove this section unless the PR adds a `biome-ignore`, `@ts-expect-error`, `@ts-ignore`, a rule-disabling `biome.json` override, or a widening to `any`/`unknown` or a type assertion at a boundary. Otherwise name the reason each one is there. -->
