# Pokebots services

This page is the source of truth for the services that Pokebots uses. A pull request that changes a
service updates this page; CI checks it. Decisions and accounts live in the Second Brain, which links
here and does not copy. Names only here: no secrets, logins or addresses.

**Last verified** is a date only when the code or configuration in this repository shows the fact.
"Not confirmed" means that a document says it, and nobody checked the live service.

| Service | What we use it for | Where it runs / dashboard | Config names | Code | Last verified |
| --- | --- | --- | --- | --- | --- |
| Headless session runner | Runs chats on a paired server. Auto can place main chats there when the server reports a shared agent folder. | Owner-managed server | `POKEBOTS_SHARED_AGENT_ROOT` (optional, mounted Agents folder with a `.pokebots-shared` marker) | `src/main/headless-runner.ts`, `src/main/session-runner-host.ts` | 2027-01-01 |
| OpenPanel Cloud | Product analytics and error reports | `api.openpanel.dev`, project "Pokebots": [dashboard](https://dashboard.openpanel.dev/pokebots/pokebots/events/events), [how to query](../.agents/skills/openpanel/SKILL.md) | `OPENPANEL_CLIENT_ID`, `OPENPANEL_CLIENT_SECRET`, `EXPO_PUBLIC_OPENPANEL_CLIENT_ID`, `EXPO_PUBLIC_OPENPANEL_CLIENT_SECRET`, `POKEBOTS_OPENPANEL_MCP_TOKEN` | `packages/telemetry`, `apps/auth-api/src/lib/analytics.ts`, `apps/mobile/src/features/analytics` | 2026-12-31. Server credentials in Dokploy: not confirmed. No Pokebots workflow sets the mobile ones, so phone events are not confirmed |
| Account service and web app (Dokploy on Contabo) | Accounts, sign-in, servers, the web app at `app.pokebots.xyz`, the API at `api.pokebots.xyz` | [Dokploy runbook](pokebots-dokploy.md) | `SELF_HOSTED_*`, `REMOTE_TICKET_*` | `docker/auth-api.Dockerfile`, `apps/auth-api/src/self-hosted` | 2026-12-31 (image and hosts). Live deployment: not confirmed |
| Landing page (Dokploy, Nginx) | `pokebots.xyz`, from the `stevmolina/pokebots-landing` repository | [Dokploy runbook](pokebots-dokploy.md#landing-page) | None | Another repository | Not confirmed |
| Doppler | Secrets, project `pokebots`, config `prd` | [Dokploy runbook](pokebots-dokploy.md) | None | None | Not confirmed |
| WorkOS | Sign-in | WorkOS dashboard | `WORKOS_OIDC_ISSUER`, `WORKOS_OIDC_CLIENT_ID`, `WORKOS_OIDC_CLIENT_SECRET` | `apps/auth-api/src/server/workos-*.ts` | 2026-12-31 (code). Production settings: not confirmed |
| Signal and TURN | Connection setup and relay between devices | `signal.pokebots.xyz` | `REMOTE_SIGNAL_URL`, `REMOTE_AUTH_WEBHOOK_URL`, `REMOTE_AUTH_WEBHOOK_SECRET`, `TURN_SHARED_SECRET` | `remote/` | 2026-12-31 (host name). Where it runs: not confirmed |
| Stripe | Billing | Stripe dashboard | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `apps/auth-api/src/server/hosted-billing.ts` | Not confirmed that Pokebots sells anything |
| Email (SMTP) | Sign-in codes and invitations | Provider not confirmed | `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT`, `EMAIL_SMTP_USERNAME`, `EMAIL_SMTP_PASSWORD`, `EMAIL_FROM` | `apps/auth-api/src/server/email-delivery.ts` | Not confirmed |
| GitHub App `PokebotsApp` | Agents act on GitHub; GitHub triggers | [Dokploy runbook](pokebots-dokploy.md#github-app-for-agents) | `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` | `apps/auth-api/src/server/github-installation-tokens.ts` | 2026-12-31 (code). Installation: not confirmed |
| Feedback GitHub App | Feedback from the app becomes GitHub issues | [Dokploy runbook](pokebots-dokploy.md#feedback-github-app) | `FEEDBACK_GITHUB_APP_CLIENT_ID`, `FEEDBACK_GITHUB_APP_PRIVATE_KEY`, `FEEDBACK_WITHDRAWN_REPOSITORY` | `apps/auth-api/src/server` | Not confirmed |
| Slack, Discord, Telegram | Chat with agents from these apps | Each provider's developer portal | `SLACK_*`, `DISCORD_*`, `TELEGRAM_*` | [Messaging](messaging.md), `remote/api` | Not confirmed in production |
| Apple push and Firebase | Phone notifications | Apple and Firebase consoles | `APNS_PRIVATE_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC`, `FCM_SERVICE_ACCOUNT` | `apps/auth-api/src/server` | Not confirmed |
| Second Brain, Rooms, Agent Computer, Devices, Shiply (`mcpbox.dev`) | Built-in apps of agents | `brain.`, `rooms.`, `computer.`, `devices.`, `shiply.mcpbox.dev` | `POKEBOTS_INTEGRATION_PRIVATE_KEY`, `POKEBOTS_INTEGRATION_WORKOS_ISSUER`, `POKEBOTS_SHIPLY_INCLUDED_PRIVATE_KEY` | `src/backend/native-integrations.ts`, `apps/auth-api/src/server/integration-token.ts` | 2026-12-31 (host names) |
| GitHub Actions and Releases | CI, desktop builds, Android APK | [Workflows](../.github/workflows) | `ANDROID_KEYSTORE_P12`, `ANDROID_KEYSTORE_PASSWORD` | `.github/workflows/pokebots-*.yml` | 2026-12-31 |
| GitHub Container Registry | Self-hosted server image | `ghcr.io/stevmolina/pokebots` | None | `.github/workflows/server-image.yml` | 2026-12-31 |
| Apple signing, notarization and TestFlight | Mac and iPhone releases | App Store Connect | `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `APPLE_TESTFLIGHT_KEY_P8`, `APPLE_TESTFLIGHT_KEY_ID`, `APPLE_MAC_P12`, `APPLE_IOS_P12`, `APPLE_P12_PASSWORD`, `APPLE_IOS_*PROFILE` | `.github/workflows/pokebots-apple-release.yml`, `scripts/apple-release.sh` | 2026-12-31 (workflow) |
| Cloudflare Worker and R2: desktop UI updates | Signed UI updates of the running Mac app | `publish.pokebots.xyz`, `updates.pokebots.xyz` | `UPDATES_PUBLISH_URL`, `UPDATES_PUBLIC_URL`, `POKEBOTS_UPDATE_SIGNING_KEY` | `.github/workflows/update-manifest.yml` | 2026-12-31 (workflow) |
| Cloudflare Worker and R2: phone updates (OTA) | JavaScript updates of the phone app | `updates.pokebots.xyz/mobile` | `MOBILE_OTA_PRIVATE_KEY`, `MOBILE_OTA_R2_ACCESS_KEY_ID`, `MOBILE_OTA_R2_SECRET_ACCESS_KEY`, `CLOUDFLARE_MOBILE_UPDATES_DEPLOY_TOKEN` | `apps/mobile-updates`, `.github/workflows/mobile-ota.yml` | 2026-12-31 (workflow and Worker settings) |
| Uptime alert | Posts to Slack when a part stops | A timer on Contabo | `SLACK_CHANNEL`, `SLACK_TOKEN_FILE` | [`docker/uptime-alert`](../docker/uptime-alert/README.md) | Not confirmed |

## Inherited from OpenBot, not used by Pokebots

Only items that the repository proves. The files stay for upstream fixes.

- The self-hosted OpenPanel server and its ClickHouse (`scripts/openpanel-sql.ts`, release health and
  release regression workflows). The workflows run only in `nightly-labs/openbot`.
- The Cloudflare production deploy of the account service (`deploy-production` in `ci.yml`).
- The `status-page`, `release` and `release-ios` workflows.
