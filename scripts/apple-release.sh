#!/bin/bash
# Run in a clean, dedicated worktree on Steven's Mac. Never installs over a local app.
set -euo pipefail
cd "$(dirname "$0")/.."
team=XH364AH8HH
export EXPO_PUBLIC_APP_ENV=production
export OPENBOT_BRAND_AUTH_API_URL=https://api.pokebots.xyz
export OPENBOT_BRAND_SIGNAL_URL=wss://signal.pokebots.xyz/v1/signal
case "${1:-}" in
  mac)
    export POKEBOTS_PUBLIC_MAC=1
    bun run voice:prepare-runtime
    bun run prepare:remote-desktop-runtime
    bun run verify:remote-desktop-runtime
    bun run prepare:cua-driver
    bun run prepare:macos-photo-picker
    bun run build
    bun scripts/apple-mac-config.ts
    bunx --no-install electron-builder --mac --arm64 --publish never --config .openbot-build/apple.json
    app="dist-apple/mac-arm64/Pokebots Desktop.app"
    codesign --verify --deep --strict "$app"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
    codesign -dv "$app" 2>&1 | grep -Fx 'Identifier=xyz.pokebots.desktop'
    grep -Eq '^owner: stevmolina$' "$app/Contents/Resources/app-update.yml"
    grep -Eq '^repo: pokebots$' "$app/Contents/Resources/app-update.yml"
    grep -Fx 'updaterCacheDirName: pokebots-desktop-updater' "$app/Contents/Resources/app-update.yml"
    ;;
  notarize)
    cd dist-apple
    app="mac-arm64/Pokebots Desktop.app"
    dmg=( *.dmg )
    zip=( *.zip )
    [[ ${#dmg[@]} == 1 && ${#zip[@]} == 1 && -f "$dmg" && -f "$zip" && -f latest-mac.yml ]]
    codesign --verify --deep --strict "$app"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
    codesign -dv "$app" 2>&1 | grep -Fx 'Identifier=xyz.pokebots.desktop'
    codesign --verify --strict "$dmg"
    for artifact in "$zip" "$dmg"; do
      result=$(xcrun notarytool submit "$artifact" --keychain-profile pokebots --wait --output-format json)
      echo "$result"
      [[ $(printf '%s' "$result" | plutil -extract status raw -) == Accepted ]]
    done
    xcrun stapler staple "$dmg"
    xcrun stapler validate "$dmg"
    spctl -a -vv -t open --context context:primary-signature "$dmg"
    spctl -a -vv -t exec "$app"
    shasum -a 256 "$zip" "$dmg"
    ;;
  ios)
    export POKEBOTS_TESTFLIGHT=1
    : "${POKEBOTS_BUILD_NUMBER:?Set a new numeric TestFlight build number}"
    cd apps/mobile
    [[ ! -e ios ]] || { echo "Use a fresh worktree without an ios directory"; exit 1; }
    node "$(node -p 'require.resolve("expo/bin/cli")')" prebuild --platform ios
    cd ios
    workspace=( *.xcworkspace )
    [[ ${#workspace[@]} == 1 && -d "$workspace" ]]
    xcodebuild -workspace "$workspace" -scheme Pokebots -configuration Release -destination 'generic/platform=iOS' \
      -derivedDataPath "$PWD/DerivedData" -jobs 3 -archivePath "$PWD/Pokebots.xcarchive" -allowProvisioningUpdates DEVELOPMENT_TEAM="$team" archive
    ;;
  testflight)
    cd apps/mobile/ios
    app=Pokebots.xcarchive/Products/Applications/Pokebots.app
    [[ $(plutil -extract CFBundleIdentifier raw "$app/Info.plist") == xyz.pokebots.mobile ]]
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
    plutil -create xml1 ExportOptions.plist
    plutil -insert method -string app-store-connect ExportOptions.plist
    plutil -insert destination -string upload ExportOptions.plist
    plutil -insert teamID -string "$team" ExportOptions.plist
    xcodebuild -exportArchive -archivePath Pokebots.xcarchive -exportOptionsPlist ExportOptions.plist \
      -exportPath export -allowProvisioningUpdates
    ;;
  *) echo "Use mac, notarize, ios or testflight" >&2; exit 2 ;;
esac
