# Pokebots Slack app

Slack CLI projects for the Pokebots Slack app. A workspace installs it through
`POST /v2/slack/authorize`, and the workspace is linked to the Pokebots server that connected it.
People mention the bot or send it a direct message, and the Slack Orchestrator agent on that server
asks the right agent and answers. No code runs here: each directory holds only the manifest.

The owner of a Slack app can name the bot anything. A host reads the bot's display name when it
connects a workspace, and the screens show that name. They show "Pokebots" until then.

| Directory | Manifest name | Redirect URL | Events and button presses |
| --- | --- | --- | --- |
| `production` | `Pokebots` | `https://api.pokebots.xyz/v2/slack/callback` | `https://signal.pokebots.xyz/v1/slack/events` |
| `development` | `Pokebots (dev)` | upstream's test Worker | upstream's Signal |

The `.slack/apps.json` files still link each directory to upstream's apps (`A0C5H5C95NH` and
`A0C5G5XGS83`), which only upstream can change. Name your own app in each command with `--app`.
There is no Pokebots development environment yet, so the development URLs are upstream's.

For local work, `bun run dev:slack` prints a tunnel address: set it as the development app's request
URL while you test.

## Apply a manifest

The manifest uses only normal bot scopes, so Slack does not need to approve anything. Signal must
serve `/v1/slack/events` first: Slack checks the request URL.

```sh
cd apps/slack-app/production
slack manifest validate --app <app ID>
slack manifest sync --app <app ID>
```

Do the same in `development` with your development app. Keep the bot scopes the same as
`SLACK_BOT_SCOPES` in `packages/contracts/src/slack-app.ts`.

## Manual settings

The manifest cannot set these. Use `slack app settings --app <id>`:

- **Basic Information**: copy the client ID, the client secret and the signing secret.
  - The Worker gets `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`.
  - Signal gets `SLACK_SIGNING_SECRET` as `<app ID>:<signing secret>`, one entry for each app.
  - Use the development app's values for the test Worker and for `bun run dev:slack` only.
- **Basic Information**: set the app icon.
- **Manage Distribution**: turn on distribution. When it is on, any workspace can install the app.
  See `LAUNCH.md` for when to do this.

Do not install the app in its home team from the settings page. Workspaces install it through Pokebots.

## Additional apps on a managed host

Keep the existing `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`. Set the account service secret
`SLACK_ADDITIONAL_APPS_SECRET` to a JSON object keyed by Slack app ID. Each value has string fields
`clientId`, `clientSecret`, and `teamId`. Each app can install in the workspace named by `teamId`.

1. In Slack, add the account service's HTTPS `/v2/slack/callback` redirect URL. Add the
   `app_mentions:read` and `chat:write` bot scopes. Use a bot token without token rotation.
2. Append the new app ID and signing secret to Signal's existing `SLACK_SIGNING_SECRET` list.
   Point the app's Event Subscriptions at Signal's HTTPS `/v1/slack/events` and subscribe to the
   `app_mention` and `app_uninstalled` bot events. Invite the app to each channel where it should answer.
3. On the host, set `OPENBOT_SLACK_APP_AGENTS` to comma-separated
   `APP_ID:WORKSPACE_ID=AGENT_ID` entries. Use a dedicated agent approved for that workspace. To use
   the existing Slack Connect button for this installation, set `OPENBOT_SLACK_CONNECT_APP_ID` to the
   new app ID before starting the host. This affects new connects. Reconnect uses the app of the
   existing connection.
4. Sign in as the host owner, open Slack Connect for the host, and complete the OAuth flow. An
   operator using the joined-host connectors API can also pass the app ID as `appId` to
   `messaging/connect` and forward the sealed callback with `messaging/complete`. Passing
   `appId: null` selects the original app even when the host sets a default for new connects.

The additional app uses its own token and sends answers in the mention's thread. Missing or
removed agent mappings leave the additional app silent. The account service stores a separate route
for the additional app. Disconnecting it removes only its own route.
