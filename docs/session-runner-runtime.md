# Use the authority image for a runner

Use the same immutable image digest on both machines. The runner starts the packaged
runner command with its own data volume. Only Contabo runs the authority. Never mount
the authority data volume, host home, Docker socket or SSH keys on the runner.

Set `POKEBOTS_IMAGE` to the full repository name with the authority's `@sha256` digest.
Set `POKEBOTS_REVISION` to its image revision. Compare the image IDs on both hosts
before activation. The entrypoint also checks the revision before it starts a runner.
The default limits are two CPUs and 2 GiB. Set `RUNNER_CPU_LIMIT` and
`RUNNER_MEMORY_LIMIT` to the approved limits for that host.

Use a separate Compose project. Check the configuration first.

```sh
docker compose -p pokebots-runner -f docker/session-runner.compose.yaml config --quiet
docker compose -p pokebots-runner -f docker/session-runner.compose.yaml run --rm runner probe
```

A new volume needs Bun and the provider programs. Install the same approved versions
as on the authority in the runner's own volume under `/data/.local/bin`. Sign in
separately as the runner user. A program in the authority volume is absent on a
new runner even with identical images. The probe checks the command search path.
A missing program reports false. A version without a verified sign-in reports null.
GitHub public access, CLI authentication and private repository access are separate.
The probe cannot confirm private access, MCP or a completed provider turn.
Its default exit status stays nonzero until all five sign-ins can be verified.
Use `probe --require codex,claude,github` to check only that subset.

Use [the pairing procedure](headless-runner.md) with a private HTTPS endpoint
reachable inside the container. A host loopback tunnel is outside its network
namespace. Do not expose the Team API to the public network. Supply the code at
the prompt. Use the same Compose project and volume for each step.

```sh
docker compose -p pokebots-runner -f docker/session-runner.compose.yaml run --rm runner openbot runner join https://home.example.org --kind server --name Workshop
docker compose -p pokebots-runner -f docker/session-runner.compose.yaml up -d runner
```

Wait for approval and for the old runner to be idle before cutover. Never run two
processes with the same pairing. Keep the previous volume. To roll back, wait for
idle, stop the new runner and restart the previous service. If Contabo is offline,
restore it first. A runner cannot accept chats or change permissions on its own.
