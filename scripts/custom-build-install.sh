#!/usr/bin/env bash
# Builds the Pokebots app (Steven's custom OpenBot build) from the current checkout and installs it
# as /Applications/Pokebots.app. Run it from a clean checkout of `origin/main` after each merge, so
# the installed app matches main.
#
#   scripts/custom-build-install.sh            build, back up, install, launch check
#   scripts/custom-build-install.sh --no-install   build and sign only
#   scripts/custom-build-install.sh --unsigned     build only, for GitHub, which has no certificate
#   scripts/custom-build-install.sh --sign <app>   sign an app that GitHub built
#
# The build follows `electron-builder.custom.yml`. The brand settings below make the text say
# Pokebots and make the app use the self-hosted account service (`scripts/service-defaults.ts`).
# It uses the Bun version in `package.json` (`packageManager`) and Node 24. When the Bun on PATH is
# another version, the script downloads the pinned one into `.openbot-build/bun-<version>` (git
# ignores it) and uses it for this run only.
# Before it replaces the installed app, it copies it to `~/Pokebots/backups/`, or to `~/OpenBot/backups/`
# while the agent folder has not moved. The app was
# `/Applications/OpenBot Custom.app` before the Pokebots name: the first run backs that copy up the
# same way and removes it, so only one custom app is installed. After the install it opens the app
# and checks that the process stays up, because macOS kills an ad hoc app with a bad signature at
# launch.
#
# Signing: electron-builder signs ad hoc. The script then signs the app bundle again with a stable
# certificate in the login keychain so macOS keeps privacy grants and Keychain Safe Storage access
# across builds. A trusted certificate (a trusted "OpenBot Custom Local Signing", "Developer ID
# Application", or "Apple Development" identity) avoids macOS Keychain PIN prompts after updates.
# If none is trusted yet, the script creates and uses the local "OpenBot Custom Local Signing"
# certificate on the first run.
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
cd "$root"
install=1
[[ "${1:-}" == "--no-install" ]] && install=0
unsigned=0
[[ "${1:-}" == "--unsigned" ]] && unsigned=1

app_name="Pokebots"
target="/Applications/${app_name}.app"
legacy_target="/Applications/OpenBot Custom.app"
bun_version="$(sed -n 's/.*"packageManager": "bun@\([0-9.]*\)".*/\1/p' package.json)"

# Prefer a trusted signing identity so macOS Keychain keeps Safe Storage access without prompting
# for a password/PIN on every update. Fall back to the local self-signed certificate if none exists.
sign_app() {
  local built="$1" signing_name valid_identities signing_hash work password
  signing_name="OpenBot Custom Local Signing"
  valid_identities="$(security find-identity -v -p codesigning 2>/dev/null || true)"
  signing_hash="$(printf '%s\n' "$valid_identities" | awk -v name="\"$signing_name\"" '$0 ~ name { print $2; exit }')"
  if [[ -z "$signing_hash" ]]; then
    signing_hash="$(printf '%s\n' "$valid_identities" | awk '/"Developer ID Application:/ { print $2; exit }')"
  fi
  if [[ -z "$signing_hash" ]]; then
    signing_hash="$(printf '%s\n' "$valid_identities" | awk '/"Apple Development:/ { print $2; exit }')"
  fi
  if [[ -z "$signing_hash" ]]; then
    if ! security find-certificate -c "$signing_name" >/dev/null 2>&1; then
      echo "Making the local signing certificate \"$signing_name\" in the login keychain"
      work="$(mktemp -d)"
      printf '%s\n' '[req]' 'distinguished_name=dn' 'prompt=no' 'x509_extensions=ext' '[dn]' \
        "CN=$signing_name" '[ext]' 'basicConstraints=critical,CA:false' \
        'keyUsage=critical,digitalSignature' 'extendedKeyUsage=critical,codeSigning' >"$work/cfg"
      openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/key.pem" -out "$work/cert.pem" \
        -days 3650 -config "$work/cfg" 2>/dev/null
      password="$(openssl rand -hex 12)"
      openssl pkcs12 -export -legacy -inkey "$work/key.pem" -in "$work/cert.pem" -out "$work/id.p12" \
        -passout "pass:$password" 2>/dev/null ||
        openssl pkcs12 -export -inkey "$work/key.pem" -in "$work/cert.pem" -out "$work/id.p12" \
          -passout "pass:$password"
      security import "$work/id.p12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$password" \
        -T /usr/bin/codesign
      rm -rf "$work"
    fi
    signing_hash="$(security find-identity -p codesigning | awk -v name="\"$signing_name\"" '$0 ~ name { print $2; exit }')"
  fi
  [[ -n "$signing_hash" ]] || { echo "No signing identity found." >&2; exit 1; }
  echo "Signing with identity $signing_hash"
  # Only the outer bundle: macOS checks the app that is responsible for the process, and the nested
  # code keeps its own signatures (the Cua driver keeps its vendor signature).
  codesign --force --sign "$signing_hash" --entitlements build/custom/entitlements.custom.plist "$built"
  codesign --verify --strict "$built"
  codesign -d -r - "$built" 2>&1 | grep designated
}

if [[ "${1:-}" == "--sign" ]]; then
  sign_app "${2:?Give the path of the app}"
  exit 0
fi

# Node 24 from Homebrew, when it is there.
if command -v brew >/dev/null 2>&1 && [[ -d "$(brew --prefix)/opt/node@24/bin" ]]; then
  export PATH="$(brew --prefix)/opt/node@24/bin:$PATH"
fi

# The pinned Bun.
if [[ "$(bun --version 2>/dev/null || true)" != "$bun_version" ]]; then
  bun_dir="$root/.openbot-build/bun-$bun_version"
  if [[ ! -x "$bun_dir/bin/bun" ]]; then
    echo "Installing Bun $bun_version in $bun_dir"
    mkdir -p "$bun_dir"
    installer="$(mktemp)"
    curl -fsSL https://bun.sh/install -o "$installer"
    # SHELL=/bin/false stops the installer from editing a shell profile.
    BUN_INSTALL="$bun_dir" SHELL=/bin/false bash "$installer" "bun-v$bun_version" >/dev/null
    rm -f "$installer"
  fi
  export PATH="$bun_dir/bin:$PATH"
fi
echo "Bun $(bun --version), Node $(node --version), commit $(git rev-parse --short HEAD)"

unset ELECTRON_RUN_AS_NODE
# The account service and Signal that the app uses when nothing else is set at start
# (`scripts/service-defaults.ts`). The text says Pokebots in the source, so no name is set here.
export OPENBOT_BRAND_AUTH_API_URL="https://api.pokebots.xyz"
export OPENBOT_BRAND_SIGNAL_URL="wss://signal.pokebots.xyz/v1/signal"
# All builds of one release have the same version. With the commit, the app sees each new build as an
# upgrade and then updates the provider CLIs (`src/main/provider-cli-app-version-store.ts`).
POKEBOTS_BUILD_COMMIT="$(git rev-parse HEAD)"
export POKEBOTS_BUILD_COMMIT
# A signed UI update orders builds by their commit count, which a shallow clone (GitHub) cannot give.
if [[ "$(git rev-parse --is-shallow-repository)" == true ]]; then
  git fetch --quiet --unshallow --filter=tree:0 origin "$POKEBOTS_BUILD_COMMIT" ||
    echo "No full history: this build takes no signed UI updates."
fi
# The app reads its commit from `build-identity.json` and not from `out/main`, so a later commit with no
# native change needs no build (`scripts/custom-app-delta.mjs`).
export POKEBOTS_BUILD_IDENTITY_FILE=1
bun install --frozen-lockfile
bun run voice:prepare-runtime
if ! bun run prepare:remote-desktop-runtime; then
  # The installer's download can fail with HTTP 504 while `gh` still gets the same release files.
  echo "Retrying the remote desktop runtime with gh release download"
  release="$(bun -e 'const l = await Bun.file("native-runtime.lock.json").json(); const r = l.remoteDesktop.artifactRelease; console.log(`${r.repository} ${r.tag}`)')"
  assets="$root/.openbot-build/remote-desktop-release"
  rm -rf "$assets" && mkdir -p "$assets"
  gh release download "${release#* }" --repo "${release%% *}" --dir "$assets" \
    --pattern 'remote-desktop-runtime-manifest.json' --pattern 'remote-desktop-runtime-darwin-arm64.tar.gz'
  bun scripts/custom-install-remote-desktop-runtime.ts "$assets"
fi
bun run verify:remote-desktop-runtime
bun run prepare:cua-driver
# This app is Apple silicon only, and the second slice doubles the compile time.
bun run prepare:macos-photo-picker --arch arm64
bun run build
node scripts/native-shell-hash.ts --identity .openbot-build/build-identity.json
rm -rf dist-custom
bunx electron-builder --dir --mac --arm64 --config electron-builder.custom.yml

built="$(find dist-custom -maxdepth 2 -name '*.app' -type d | head -n 1)"
[[ -n "$built" ]] || { echo "No app in dist-custom." >&2; exit 1; }
echo "Built $built"

[[ "$unsigned" == 0 ]] || exit 0
sign_app "$built"
[[ "$install" == 1 ]] || exit 0

for installed in "$target" "$legacy_target"; do
  if pgrep -f "${installed}/Contents/MacOS" >/dev/null; then
    echo "$(basename "$installed" .app) is running. Quit it, then run this script again." >&2
    exit 1
  fi
done

for installed in "$target" "$legacy_target"; do
  [[ -d "$installed" ]] || continue
  # The official OpenBot app also uses ~/OpenBot. Once Pokebots has its own folder, backups go there.
  backups="$HOME/OpenBot/backups"
  [[ -f "$HOME/Pokebots/.pokebots-folder.json" ]] && backups="$HOME/Pokebots/backups"
  mkdir -p "$backups"
  label="$(basename "$installed" .app)"
  backup="$backups/${label// /-}-before-$(git rev-parse --short HEAD)-$(date -u +%Y%m%dT%H%M%SZ).app"
  ditto "$installed" "$backup"
  echo "Backed up $installed to $backup"
  rm -rf "$installed"
done
ditto "$built" "$target"
echo "Installed $target"

# Launch check: the process must still run after 15 seconds.
open -a "$target"
sleep 15
if pgrep -f "${target}/Contents/MacOS" >/dev/null; then
  echo "Launch check passed: ${app_name} is running."
else
  echo "Launch check failed: ${app_name} quit. See /usr/bin/log show --last 2m --predicate 'process == \"amfid\"'." >&2
  exit 1
fi
