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
