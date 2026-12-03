# Gemini 4 Live on the web

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). Use a separate project with billing disabled if you want to stay on the free tier. Google may use free-tier audio and text to improve its products.
2. Start the updated Pokebots host with `GEMINI_API_KEY` and `POKEBOTS_GEMINI_LIVE=1` in its process environment. Keep the key on the host. A Doppler secret must be injected into the host environment at startup.
3. Sign in as the host owner on the updated web app. In **Account settings → Preferences → Live voice**, turn on **Gemini 4 Live (experimental)**. Open an agent chat and start voice from the message box.

The host issues a one-use Google token with a five-minute limit. The browser streams the microphone directly to Google. Gemini answers ordinary conversation. Explicit requests for agent work go to the current chat or side thread with the relevant context from the call. You can keep talking while the agent works. When the result is ready, Gemini speaks it once when the conversation is idle. Both the web app and the host need this update for the new task behavior. Use sample data when testing.

To stop using Gemini, turn off its switch. To disable it for the host, remove `POKEBOTS_GEMINI_LIVE` from the process environment and restart the host.
