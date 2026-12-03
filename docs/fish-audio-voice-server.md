# Fish Audio for dictation and spoken replies

Run the optional Fish Audio voice server to use Vercel AI Gateway for dictation and spoken replies. Microphone recordings and reply text go to Vercel AI Gateway and Fish Audio when the corresponding route is on. The server requires a separate key for the app. It keeps the Vercel key on the server.

1. In a checkout with dependencies installed, set `AI_GATEWAY_API_KEY` to a Vercel AI Gateway key. Use a dedicated key that expires by January 1, 2027 at 00:00 UTC. Set `OPENBOT_FISH_VOICE_KEY` to a different random secret of at least 32 characters. Keep both in the environment where the server runs.
2. Run `bun scripts/fish-voice-server.ts`. On the same computer, the address is `http://127.0.0.1:8788/v1`. For another device, use an HTTPS reverse proxy that forwards requests to this loopback address and preserves the `Authorization` header.
3. In **Settings → Voice → Voice server**, enter the address and the voice server key. Connect, then enable dictation, spoken replies, or both. The server lists Transcribe 2 Pro, S3 Pro, and one voice.
4. To change the voice, set `OPENBOT_FISH_VOICE_ID` to its [Fish Audio voice ID](https://fish.audio/app/discovery), restart the server, and reconnect in the app. The default is Sarah.
5. To return to your prior voice setup, turn off both routes or remove the voice server in Settings. Stop the server process if no devices use it.

The adapter stops generation when the model catalog reports a price or cannot confirm zero pricing. It also stops all routes at 00:00 UTC on January 1, 2027. It never switches to a different model. This limit follows the [Vercel promotion](https://vercel.com/changelog/fish-audio-s3-pro-and-transcribe-2-pro-now-available-on-ai-gateway-for-free). Fish Audio detects the language automatically.

Run `bun scripts/fish-voice-server-smoke.ts` to check the adapter with a simulated Gateway. The test makes no external model calls.
