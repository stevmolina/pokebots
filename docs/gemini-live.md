# Gemini 4 Live on the web

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). Use a separate project with billing disabled if you want to stay on the free tier. Google may use free-tier audio and text to improve its products.
2. Start the updated Pokebots host with `GEMINI_API_KEY` and `POKEBOTS_GEMINI_LIVE=1` in its process environment. Keep the key on the host. A Doppler secret must be injected into the host environment at startup.
3. Sign in as the host owner on the updated web app. **Gemini 4 Live (recommended)** in **Account settings → Preferences → Live voice** is on by default when the host serves it. It is the main live voice: it is listed first, and it wins over Codex live voice when both are on. Turn it off there to use Codex live voice or no live voice. A choice that you saved before stays. Open an agent chat and start voice from the message box.

The host issues a one-use Google token with a five-minute limit. The browser streams the microphone directly to Google. Gemini answers ordinary conversation. Explicit requests for agent work go to the current chat or side thread with the relevant context from the call. You can keep talking while the agent works. When the result is ready, Gemini speaks it once when the conversation is idle. Both the web app and the host need this update for the new task behavior. Use sample data when testing.

## What the call does for you

These fixes come from Voice Lab (`stevmolina/voice-lab`, pull request 1), where they were measured on the same clips:

- An agent result that arrives while you talk waits, and Gemini speaks it once you are quiet. If Gemini does not speak it, the page reminds Gemini once.
- While the agent works, Gemini says a short "let me check".
- If Gemini says it will check something but does not start the agent, the page asks it to start the agent.
- The replies stay in the language that you speak. The page names that language to Gemini with each result.
- A repeated request gets the running or finished result at once. The agent does not run twice.

## Timings and cost

Turn on **Show call timings** under Live voice. Under the voice pill, a panel shows, for your latest turn, the time from the end of your speech to each step: turn detected, first audio, agent called, agent first text, agent done, answer audio, and barge-in stop (from when you start to talk over a reply to when it stops). It also shows the estimated cost of the call at Google's paid list price (read 2026-12-07 from https://aistudio.google.com/docs/pricing). A key in a project without billing uses the free tier, which bills $0.

## Measure it

`scripts/gemini-live-voice-e2e.ts` plays Voice Lab's clips through the real web client and a dev host, and writes `.openbot-build/gemini-live-voice/<label>/report.json`. Start the stack with `GEMINI_API_KEY` and `POKEBOTS_GEMINI_LIVE=1`, then run `bun scripts/gemini-live-voice-e2e.ts --agent=<agent name>`. The header of the script lists its options.

To stop using Gemini, turn off its switch. To disable it for the host, remove `POKEBOTS_GEMINI_LIVE` from the process environment and restart the host.

## Managed voice

Managed voice gives signed-in users cloud dictation and live conversation without a personal provider
key. On first use, the app shows which data leaves the device and offers on-device voice before
recording starts. A changed disclosure requires new cloud consent. An on-device choice still applies.
Saved recognizers and existing Live switches keep their choices. Managed Live uses the account
service for admission and the current chat's host for agent tasks. Joined hosts need the
`managed-live-task-v1` capability to connect agent tasks to a managed call.

The account service does the following.

1. Confirms the signed-in account and the notice version.
2. Checks that a dedicated provider key has a current free-plan verification.
3. Reserves capped usage in the account database before contacting the provider. The same write
   checks account limits, shared limits and active reservations.
4. Sends at most a minute of mono WAV, the current chat's agent name and learned spelling hints to
   Groq Whisper Large V3 when its free verification is current. Otherwise, dictation uses Gemini
   3.1 Flash-Lite if its free verification is current and the client supports the new notice.
   Live voice requests a one-use Gemini 4 Live token with a two-minute message deadline.
5. Applies spelling corrections to dictation. It preserves all other words, punctuation and
   numbers. The device sends a small spelling pair only when it detects a correction to dictated
   text. It sends no draft or chat history to learn corrections.

Dictation uses running 24-hour limits of 300 seconds per account and 3,600 seconds shared.
Groq and Gemini dictation also share a running hourly limit of 1,800 seconds.
Each request reserves at least 10 seconds. Live uses 360 seconds per account and 2,400 seconds
shared. Each call reserves all 120 seconds. Both providers also have per-minute and active
reservation limits. Failed requests consume their reservation. Dictation can retry with the same
recording on device where a local recognizer is available. If live voice cannot start or ends,
the app shows the error. A local conversation uses a separate start.

### Provision the account service

Apply the account database migration before switching on the managed providers. Use a single
account database writer for all instances sharing the same provider keys. Place these values in
the account service's secret environment, never in the app, client, or chat host:

- `MANAGED_VOICE_GROQ_KEY` and `MANAGED_VOICE_GROQ_FREE_VERIFIED`
- `MANAGED_VOICE_GEMINI_KEY` and `MANAGED_VOICE_GEMINI_FREE_VERIFIED`

To exempt one account from the app's quotas and request throttling, set
`MANAGED_VOICE_UNCAPPED_ACCOUNT_ID` in the account service environment to that account's exact
signed-in user ID. Use Steven's verified account ID for the Pokebots deployment. Unset the value
to apply quotas to every account. Exempt requests skip the shared app counters. The same provider
free-only checks, provider limits, recording size and single-use Live token deadlines still apply.

For each provider, confirm that the key belongs to a dedicated free-only project or organization
with billing disabled and that it can use the exact voice model. Keep billing disabled for that
project. Set the verification to `<expiry Unix milliseconds> <lowercase SHA-256 of the trimmed key>`.
The account service accepts verifications for up to seven days. It does not read a billing
dashboard or accept a provider key as proof of the plan. Unset the verification before changing a
provider plan. Rotate the key and its verification together. A missing, changed or expired
verification disables that managed provider. Each dictation request uses one provider. If it fails,
dictation uses the on-device recognizer where available.

The app limits do not control provider subscriptions. Dedicated credentials and disabled billing
are required for the free-only deployment. See [Groq free plan limits](https://console.groq.com/docs/rate-limits)
and [Google's Live token deadlines](https://ai.google.dev/gemini-api/docs/ephemeral-tokens).
