---
name: openpanel
description: Query Pokebots product analytics and error reports (events, sessions, profiles, funnels, retention, active users) in OpenPanel Cloud, and check usage stats. Use when someone asks whether there are usage stats, debugging with real usage data, checking whether an event fires, counting affected users, or answering a product or growth question.
---

# OpenPanel analytics

Pokebots has usage stats. All surfaces send to **OpenPanel Cloud** (`https://api.openpanel.dev`), a
managed service. Pokebots does not run its own analytics server. See [services](../../../docs/services.md).

- Project: **Pokebots**.
  Dashboard: <https://dashboard.openpanel.dev/pokebots/pokebots/events/events>.
- Project ID: probably `pokebots` (from the dashboard URL, not confirmed). Confirm it with the
  `list_projects` tool.
- Event names and properties: [ANALYTICS.md](../../../ANALYTICS.md). Check recent events before you
  report what is covered.

## Query with a token

`scripts/openpanel.ts` calls the MCP server at `https://api.openpanel.dev/mcp`. It needs
`POKEBOTS_OPENPANEL_MCP_TOKEN` in the shell:

```sh
bun scripts/openpanel.ts tools                       # list the tools
bun scripts/openpanel.ts tools <tool>                # show the input schema of one tool
bun scripts/openpanel.ts call list_projects
bun scripts/openpanel.ts call <tool> '<json args>'   # call a tool; the result is JSON
```

To make a token: in the dashboard, open the Pokebots project, then Settings, API Clients. Make a
client with `read` access. The token is `base64(<client id>:<client secret>)`
([OpenPanel MCP docs](https://openpanel.dev/docs/mcp)). Do not use `OPENPANEL_MCP_TOKEN` from the
encrypted env files: it is inherited from the upstream project.

## Query with no token

Open the dashboard in a browser that is signed in to OpenPanel (the shared browser or the browser of
the developer). If no session is signed in, ask the developer. Do not say that there are no stats.

## Privacy

- Never print the token, a key, or `.env.keys`.
- Profiles contain email addresses and account IDs. Do not copy them into issues, pull requests,
  commits or logs. Use counts, or an ID only when the developer asks for one.
- The repository is public. Do not commit analytics data.
- Before you change or delete a dashboard that you did not make in this task, ask the developer.

## Upstream only

These read the upstream analytics server over SSH and ClickHouse. OpenPanel Cloud gives no direct
ClickHouse access, so they **do not work for Pokebots** and their data is not Pokebots data:

- `scripts/openpanel-sql.ts` (SQL and percentiles).
- `scripts/release-health.ts` and `.github/workflows/release-health.yml`.
- `scripts/release-regression-report.ts` and `.github/workflows/release-regression.yml`.

The two workflows run only in `nightly-labs/openbot`. Keep the files for upstream fixes.

## Release regression report

Upstream only: see above. For a Pokebots release, compare `system_unclean_exit` (by
`previous_app_version`) and `system_startup` of the new and the previous version in the dashboard or
with the query tools.
