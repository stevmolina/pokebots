#!/bin/bash
# Run in a clean, dedicated worktree. Never installs over a local app.
# GitHub runs it from pokebots-apple-release.yml, which sets APPLE_API_KEY_PATH, APPLE_API_KEY_ID and
# APPLE_API_ISSUER (App Store Connect key). Without them, notarize uses the Keychain profile of this Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
team=XH364AH8HH
export EXPO_PUBLIC_APP_ENV=production
export OPENBOT_BRAND_AUTH_API_URL=https://api.pokebots.xyz
export OPENBOT_BRAND_SIGNAL_URL=wss://signal.pokebots.xyz/v1/signal
case "${1:-}" in
  mac)
    bash scripts/apple-release.sh mac-build
    bash scripts/apple-release.sh mac-package
    ;;
  mac-build)
    export POKEBOTS_PUBLIC_MAC=1
    bun run voice:prepare-runtime
    bun run prepare:remote-desktop-runtime
    bun run verify:remote-desktop-runtime
    bun run prepare:cua-driver
    bun run prepare:macos-photo-picker
    bun run build
    ;;
  mac-package)
    # The only step of the Mac build that needs the certificate.
    export POKEBOTS_PUBLIC_MAC=1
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
    auth=(--keychain-profile pokebots)
    if [[ -n "${APPLE_API_KEY_PATH:-}" ]]; then
      auth=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER")
    fi
    for artifact in "$zip" "$dmg"; do
      result=$(xcrun notarytool submit "$artifact" "${auth[@]}" --wait --output-format json)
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
    bash scripts/apple-release.sh ios-project
    bash scripts/apple-release.sh ios-archive
    ;;
  ios-project)
    export POKEBOTS_TESTFLIGHT=1
    : "${POKEBOTS_BUILD_NUMBER:?Set a new numeric TestFlight build number}"
    cd apps/mobile
    [[ ! -e ios ]] || { echo "Use a fresh worktree without an ios directory"; exit 1; }
    node "$(node -p 'require.resolve("expo/bin/cli")')" prebuild --platform ios
    ;;
  ios-archive)
    export POKEBOTS_TESTFLIGHT=1
    : "${POKEBOTS_BUILD_NUMBER:?Set the same build number as for ios-project}"
    cd apps/mobile/ios
    signing=(-allowProvisioningUpdates DEVELOPMENT_TEAM="$team")
    # GitHub has no Xcode account. It signs in the next step, away from the build scripts.
    if [[ -n "${POKEBOTS_IOS_UNSIGNED:-}" ]]; then signing=(CODE_SIGNING_ALLOWED=NO); fi
    workspace=( *.xcworkspace )
    [[ ${#workspace[@]} == 1 && -d "$workspace" ]]
    xcodebuild -workspace "$workspace" -scheme Pokebots -configuration Release -destination 'generic/platform=iOS' \
      -derivedDataPath "$PWD/DerivedData" -jobs 3 -archivePath "$PWD/Pokebots.xcarchive" "${signing[@]}" archive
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
  ios-sign)
    # Signs a copy of the archived app with the App Store profile and packs the IPA. `codesign` does
    # it because `xcodebuild -exportArchive` without an Xcode account refuses a profile that Xcode made.
    : "${POKEBOTS_IOS_PROFILE:?Set the path of the App Store profile}"
    : "${POKEBOTS_KEYCHAIN:?Set the keychain that holds the Apple Distribution certificate}"
    cd apps/mobile/ios
    rm -rf export
    mkdir -p export/Payload
    ditto Pokebots.xcarchive/Products/Applications/Pokebots.app export/Payload/Pokebots.app
    app=export/Payload/Pokebots.app
    [[ $(plutil -extract CFBundleIdentifier raw "$app/Info.plist") == xyz.pokebots.mobile ]]
    [[ ! -e "$app/PlugIns" && ! -e "$app/Extensions" ]] || { echo "An app extension needs its own profile"; exit 1; }
    security cms -D -i "$POKEBOTS_IOS_PROFILE" -o export/profile.plist
    [[ $(plutil -extract Entitlements.application-identifier raw export/profile.plist) == "$team.xyz.pokebots.mobile" ]]
    # The generated app and its App Store profile must both request production push.
    cp Pokebots/Pokebots.entitlements export/requested.entitlements
    [[ $(plutil -extract aps-environment raw export/requested.entitlements) == production ]]
    [[ $(plutil -extract Entitlements.aps-environment raw export/profile.plist) == production ]]
    plutil -remove aps-environment export/requested.entitlements
    own=$(plutil -convert json -o - export/requested.entitlements)
    [[ $own == '{}' ]] || { echo "Unexpected app entitlements: $own"; exit 1; }
    plutil -create xml1 export/app.entitlements
    plutil -insert application-identifier -string "$team.xyz.pokebots.mobile" export/app.entitlements
    plutil -insert 'com\.apple\.developer\.team-identifier' -string "$team" export/app.entitlements
    plutil -insert get-task-allow -bool false export/app.entitlements
    plutil -insert beta-reports-active -bool true export/app.entitlements
    plutil -insert aps-environment -string production export/app.entitlements
    cp "$POKEBOTS_IOS_PROFILE" "$app/embedded.mobileprovision"
    sign=(codesign --force --timestamp --generate-entitlement-der --keychain "$POKEBOTS_KEYCHAIN" --sign "Apple Distribution: Steven Molina ($team)")
    for item in "$app"/Frameworks/*; do "${sign[@]}" "$item"; done
    "${sign[@]}" --entitlements export/app.entitlements "$app"
    codesign --verify --deep --strict "$app"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -F 'Authority=Apple Distribution'
    signed_push=$(codesign -d --entitlements :- "$app" | plutil -extract aps-environment raw -)
    [[ $signed_push == production ]]
    echo "Verified signed aps-environment: $signed_push"
    (cd export && ditto -c -k --norsrc --keepParent Payload Pokebots.ipa)
    ;;
  ios-upload)
    ipa=apps/mobile/ios/export/Pokebots.ipa
    for action in --validate-app --upload-app; do
      API_PRIVATE_KEYS_DIR="$(dirname "$APPLE_API_KEY_PATH")" xcrun altool "$action" --type ios --file "$ipa" \
        --apiKey "$APPLE_API_KEY_ID" --apiIssuer "$APPLE_API_ISSUER"
    done
    ;;
  *) echo "Use mac, notarize, ios or testflight (GitHub: mac-build, mac-package, ios-project, ios-archive, ios-sign, ios-upload)" >&2; exit 2 ;;
esac
