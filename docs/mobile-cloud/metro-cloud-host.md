# Metro cloud host for Limrun phones

Runs the `apps/mobile` Metro bundler near the Limrun US East cloud iPhones,
behind the buffering proxy (`scripts/metro-cloud-proxy.mjs`) so the Expo
manifest and bundle point at the public https host. Measured 2026-12-06:
warm iOS dev bundle 51.8 MB in ~4 s via tunnel, manifest ~7 s, no
localhost leaks. First cold transform takes ~2 min (see caveat below).

## Option A: GitHub Actions runner (preferred, free)

Public repo, so `ubuntu-24.04` runners cost nothing and usually land in US
regions. Workflow: `.github/workflows/metro-cloud-host.yml`.

```sh
gh workflow run metro-cloud-host.yml --ref <branch-with-the-workflow> \
  -R stevmolina/pokebots --field minutes=60
```

First run needs the workflow file on the default branch: GitHub only
registers and dispatches workflows present on `main`, even with `--ref`.
After that one-time landing, `--ref` picks the branch code.

Find the URL:

```sh
gh run list -R stevmolina/pokebots --workflow metro-cloud-host.yml --limit 1
gh run view <id> -R stevmolina/pokebots --log | grep -E 'READY|METRO_PUBLIC_URL'
```

The log also prints in-runner measurements (manifest time, cold/warm
localhost bundle time and size, runner city via ipinfo). The job ends by
itself after `minutes` (clamped to ~340); cancelling the run stops billing
nothing and leaves nothing behind.

## Option B: OVH VPS fallback (Beauharnois, Canada)

VPS has ~2.6 GB free RAM, so Metro runs under a hard 2 GB cap via a
transient user service (lingering is on, so it survives logout). Plain
`systemd-run --scope` needs interactive auth on this box; use `--user`.

One-time setup (kept in `~/metro-cloud`: `node-bin/` Node 24,
`cloudflared` pinned 2026.12.0):

```sh
ssh ovh
```

Start (each run needs a fresh quick-tunnel URL):

```sh
cd ~/metro-cloud
git clone --depth 1 --branch <branch> https://github.com/stevmolina/pokebots.git repo  # first time
export PATH="$HOME/metro-cloud/node-bin/bin:$HOME/.bun/bin:$PATH"
(cd repo && bun install --frozen-lockfile)  # first time / after lockfile changes
rm -f metro.log cloudflared.log proxy.log
systemd-run --user -p MemoryMax=2G -p Description=metro-cloud-host \
  --unit=metro-cloud-host --collect bash -c \
  'export PATH="$HOME/metro-cloud/node-bin/bin:$HOME/.bun/bin:$PATH"; export CI=true EXPO_NO_TELEMETRY=1; cd "$HOME/metro-cloud/repo/apps/mobile"; exec bunx expo start --port 8092 >>"$HOME/metro-cloud/metro.log" 2>&1' < /dev/null
for i in $(seq 1 120); do curl -sf --max-time 5 http://127.0.0.1:8092/status | grep -q packager-status && break; sleep 2; done
setsid nohup ./cloudflared tunnel --url http://127.0.0.1:8093 --no-autoupdate < /dev/null > cloudflared.log 2>&1 &
TUNNEL_URL=$(for i in $(seq 1 45); do u=$(grep -oE 'https://[a-zA-Z0-9.-]+\.trycloudflare\.com' cloudflared.log | head -n 1); [ -n "$u" ] && { echo "$u"; break; }; sleep 2; done)
PUBLIC_HOST="${TUNNEL_URL#https://}" TARGET_PORT=8092 LISTEN_PORT=8093 \
  LOG=$HOME/metro-cloud/metro-cloud-proxy-access.log \
  setsid nohup $HOME/metro-cloud/node-bin/bin/node $HOME/metro-cloud/repo/scripts/metro-cloud-proxy.mjs < /dev/null > proxy.log 2>&1 &
curl -s --max-time 15 "${TUNNEL_URL}/status"; echo "URL: ${TUNNEL_URL}"
```

Warm the bundle once from the VPS (see caveat), then give phones `${TUNNEL_URL}`:

```sh
P=$(curl -s -H 'Accept: application/expo+json' -H 'expo-platform: ios' "${TUNNEL_URL}/" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).launchAsset.url))')
curl -s -o /dev/null -w '%{http_code} %{time_total}s %{size_download}B\n' "http://127.0.0.1:8092/${P}"
```

Stop and clean up:

```sh
systemctl --user stop metro-cloud-host.service
pkill -f 'cloudflared tunnel --url http://127.0.0.1:8093'
pkill -f 'metro-cloud-proxy.mjs'
```

## Caveats

- Cold start: the first iOS dev bundle transform peaks at ~1.9 GB RAM
  (inside the 2 GB cap, but close) and takes ~2 min. Cloudflare's edge
  times out at ~100 s (HTTP 524), so the very first phone fetch can fail
  while Metro is still transforming. Always warm once via localhost
  (command above); after that, tunnel fetches are fast.
- Manifest responses are slowish (~7 s) even warm: tunnel + Expo dev
  server overhead, not bandwidth. Bundle throughput is fine (~12 MB/s).
- The dev bundle embeds the public host for its sourcemap/HMR URLs
  (proves the `Forwarded` headers work); inert `127.0.0.1` defaults stay
  inside third-party client code and are never fetched by the phone.
