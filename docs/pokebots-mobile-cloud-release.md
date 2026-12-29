# Pokebots phone app: cloud release plan

Goal: a merge to `main` reaches Steven's iPhone and iPad with no Mac and no phone cable in the loop.
Status: the two lanes are built, with other names than in this plan. Written 2026-12-02. The current
description is [the mobile README](../apps/mobile/README.md#over-the-air-updates).

## Why this is needed

Today the phone app is built by hand on the MacBook with a free Apple account (`bun run ios:personal`).
That path has six known problems, found in the chats of 16 to 29 Nov 2026:

1. The free signature expires every 7 days.
2. The Mac must reach an unlocked phone on the same Wi-Fi.
3. Xcode on the Mac can be signed out of the Apple account.
4. Every update is a full 10 to 60 minute build on a busy Mac.
5. Other jobs (cleanup, parallel chats) delete or collide with the build.
6. The personal build turns over-the-air (OTA) updates off, so a JavaScript fix cannot skip the build.

## What was tested (2026-12-02, run 46975527149)

A free GitHub-hosted Mac (runner label `xcode-27`, macOS 27.0.1, Xcode 27.0 to 27.2) built the app
from a clean checkout without signing: 3 minutes to generate the iOS project, 29 minutes to compile.
The run reported no billable time. The repo is public, so standard runners are free.
Not tested: signing and the TestFlight upload. Both need the paid Apple account.

## Target design

Two lanes, both started by a merge to `main` that touches `apps/mobile`.

| Lane | When | Path | Time to phone |
|---|---|---|---|
| OTA | JavaScript or asset change only | Linux runner exports the bundle, signs it with our key, uploads to our R2 bucket. Our Cloudflare worker serves the manifest. The app checks on launch. | about 10 min |
| Native build | A native module, permission or SDK change (the Expo fingerprint changes) | `xcode-27` runner builds a signed IPA with `eas build --local`, then fastlane uploads it to TestFlight. TestFlight updates the phone. | about 45 min |

`bun run mobile:ota:check` already decides which lane a change needs. A store build must be tagged
(`mobile-build/...`) by `record-build` before OTA can target it.

## What the repo has from upstream, and why it does not work for us yet

| Piece | Upstream value | Problem for Pokebots |
|---|---|---|
| iOS bundle ID and Android package | `run.openbot.mobile` | Belongs to upstream. We need our own, for example `xyz.pokebots`. |
| Apple team | `8A47NKRZSJ` | Upstream team. |
| Expo owner and project | `openbot`, project `eeec730f-...` | Upstream account. |
| OTA server | `updates.openbot.run`, certificate in `apps/mobile/certs` | Upstream server and signing key. |
| Universal links | `applinks:openbot.run` | Upstream domain. |
| Fastlane app ID | `run.openbot.mobile` | Must match our bundle ID. |
| Workflows `release-ios`, `mobile-ota`, `mobile-updates-deploy` | gated by `github.repository == 'nightly-labs/openbot'` | Never run in our repo. |

## What Steven must do (only he can; about 30 minutes)

1. Join the Apple Developer Program as an individual ($99 per year). Note the Team ID.
2. In App Store Connect: create the app record for the new bundle ID. Create an API key with the App Manager role. Keep the `.p8` file, the Key ID and the Issuer ID.
3. Create a free Expo account and an access token (EAS keeps the signing certificate, the provisioning profile and the build number).
4. In Cloudflare: create an R2 bucket and an API token for the update worker. Pick the update domain (for example `updates.pokebots.xyz`).
5. Give the secrets to the agent through the secret card, never in chat. They go to GitHub environments (`release-ios`, `release-mobile-ota`, `cloudflare-production`) and to Doppler:
   `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY`, `EXPO_TOKEN`, `MOBILE_OTA_PRIVATE_KEY`,
   `MOBILE_OTA_R2_ACCESS_KEY_ID`, `MOBILE_OTA_R2_SECRET_ACCESS_KEY`,
   `CLOUDFLARE_MOBILE_UPDATES_DEPLOY_TOKEN`, and the variable `CLOUDFLARE_ACCOUNT_ID`.
6. Install TestFlight on the iPhone and iPad once, and accept the internal tester invite.

## What the agent does (small pull requests, in this order)

1. **Our own identity, in the brand layer.** Set the bundle ID, team, Expo owner and project, update URL, associated domain and fastlane app ID through `pokebotsConfig` and the brand layer, not by editing source. `AGENTS.md` says to keep "OpenBot" in the source so the daily upstream merge does not conflict.
2. **Our own OTA signing key.** Generate a new key pair. The public certificate goes in the repo, the private key in `MOBILE_OTA_PRIVATE_KEY`.
3. **Our own workflows, in new files** (`pokebots-release-ios.yml`, `pokebots-mobile-ota.yml`, `pokebots-mobile-updates-deploy.yml`), copied from upstream with the repository gate changed. New files do not conflict with the daily upstream merge. Do not edit the upstream files.
4. **Deploy the update worker** (`apps/mobile-updates`) to our Cloudflare with our domain and bucket.
5. **First native build**, started by hand (`workflow_dispatch`): build, upload to TestFlight, run `record-build`. Install from TestFlight on the iPhone and iPad.
6. **First OTA update**: change one visible string, merge, confirm the phone shows it without a new install.
7. **Turn on the triggers**: a merge to `main` that touches `apps/mobile` runs the lane that `mobile:ota:check` picks.
8. **Phone tests in the PR**: boot a simulator on the `xcode-27` runner, run a Maestro flow, attach screenshots and a video to the PR. Free for a public repo.
9. **Retire the personal build** (`ios:personal`), the Mac signing steps and the notes about 7-day re-signing.
10. **Turn on what the free account blocked**: push alerts (an APNs key), Share to Pokebots, the widget and website links.

## Costs

| Item | Cost |
|---|---|
| Apple Developer Program | $99 per year |
| GitHub `xcode-27` and Linux runners | $0 on a public repo |
| Expo account (credentials only, builds run on GitHub) | $0 |
| Cloudflare R2 and Workers for OTA | $0 on the free tier at this size (assumed) |
| Crash reports (Sentry, optional) | $0 on the free tier (assumed) |
| Real-device cloud testing (BrowserStack, AWS Device Farm) | optional, paid, not planned |

## Risks and unknowns

- **TestFlight builds expire after 90 days.** Add a monthly scheduled native build so the phone never ends up with an expired build.
- **A private repo would not be free.** If the repo goes private, macOS minutes cost money.
- **Free runners are slower and can queue.** A native build takes about 45 minutes with signing. Nothing waits on it.
- **Push, App Group and Associated Domains need their App IDs registered.** EAS registers them on the first build. Check the first build's capabilities in the Apple portal.
- **Universal links** need an `apple-app-site-association` file on our domain.
- **Internal testers need no Apple review.** Only external testers do. Steven is an internal tester.
- **The Expo fingerprint decides the lane.** If it changes for a non-native reason, the agent opens a native build that was not needed. That costs time, not money.

## Done looks like

Steven merges a UI change on the web client. Ten minutes later the iPhone shows it after a relaunch, and no Mac was involved.
A native change takes about 45 minutes and arrives through TestFlight.
