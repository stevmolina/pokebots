# Verified completion on a self-hosted server

Verified completion is off by default. It keeps selected release work open until the server runs the expected build and a real task flow succeeds.

Set `OPENBOT_VERIFIED_TARGET` to a short environment name, such as `staging`. The server also needs its normal `OPENBOT_IMAGE_REVISION`. A 9-character or 40-character lowercase Git revision is valid. Restart the server after an environment change.

Opt in one agent and workflow:

```sh
openbot verified policy agent=<agent-id> workflow=<workflow-id> enabled=yes
```

An exact agent and workflow setting has priority. The supported fallbacks are `<agent>:default`, `default:<workflow>`, and `default:default`. No setting means off. Use `enabled=no` at the more specific level to override an enabled fallback.

Enable the release workflow to enroll new bot-created pull requests in stevmolina/pokebots. The server checks GitHub and compares the merge commit with the running revision. A link alone does not enroll a task.

Start work with one type: `ship-feature`, `verify-deployment`, `recover-failure`, or `deliver-proof`. Keep the returned `run` value. Every later event must name that run. Delegation records `workerAgent` and `workerTask`; the original agent and task stay the owner.

```sh
openbot verified start agent=<owner> task=<task> workflow=<workflow> event=<unique-id> \
  type=ship-feature build=<revision> target=<environment>
```

The reusable flow is: start, delegate when needed, record installation, run the real task flow, and attach its JSON proof. Pokebots records successful real turns and the lifecycle of linked GitHub pull requests. The control socket refuses caller-supplied success, pull request, and stall events. A `ship-feature` also needs a merged pull request. A child merge or closure wakes the owner but does not complete the parent.

Proof is mandatory. Store `<user-data>/verified-work-v1.json.<proof-id>.json` as a regular, user-only file with the current run, owner agent, owner task, workflow, target, build, timestamp, zero exit code, and at least one named successful check. Its timestamp must follow the installed build and successful flow. Then use `verify` with its proof ID. Text such as `result=pass` has no effect.

`openbot verified status` shows verified outcomes, cycle and wait time, interventions, handoffs, reopens, daily unresolved work, and weekly overlap and repeated failures. Retries have their own count. Interventions count unique responses to human approval requests. Attention time is unavailable.

For a safe retry, first record `failed`, inspect the cause, then use `retry safe=yes`. The limit is three across all handoffs. Waiting, approval, and canceled work never retries or sends a stall notice. An unresolved failure goes to the root owner once, including after a restart.

To roll back, set the policy to `enabled=no` and remove `OPENBOT_VERIFIED_TARGET`, then restart. Existing records stay in the user-data folder for audit. They no longer gate ordinary work.

[Coding completion](coding-completion.md) is a different policy: it is on by default and holds each coding request open until its pull requests are merged.
