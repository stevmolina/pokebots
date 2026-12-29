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
    # Signs a copy of the archived app with one App Store profile per target and packs the IPA.
    # `codesign` does it because `xcodebuild -exportArchive` without an Xcode account refuses a
    # profile that Xcode made. A missing profile or an extension that is not inside PlugIns stops here.
    : "${POKEBOTS_IOS_PROFILE:?Set the path of the App Store profile}"
    : "${POKEBOTS_KEYCHAIN:?Set the keychain that holds the Apple Distribution certificate}"
    root=$PWD
    cd apps/mobile/ios
    rm -rf export
    mkdir -p export/Payload export/sign
    ditto Pokebots.xcarchive/Products/Applications/Pokebots.app export/Payload/Pokebots.app
    app=export/Payload/Pokebots.app
    check=(bun "$root/scripts/apple-ios-extension-sign.ts" check --app "$app" --project "$PWD" --profile "$POKEBOTS_IOS_PROFILE" --out export/sign/plan.json)
    if [[ -n "${POKEBOTS_IOS_EXTENSION_PROFILES:-}" ]]; then
      IFS=':' read -r -a extension_profiles <<< "$POKEBOTS_IOS_EXTENSION_PROFILES"
      for profile in "${extension_profiles[@]}"; do
        [[ -n "$profile" ]] || continue
        check+=(--extension-profile "$profile")
      done
    fi
    "${check[@]}"
    sign=(codesign --force --timestamp --generate-entitlement-der --keychain "$POKEBOTS_KEYCHAIN" --sign "Apple Distribution: Steven Molina ($team)")
    sign_target() {
      local target=$1 profile=$2 entitlements=$3
      if [[ -d "$target/Frameworks" ]]; then
        shopt -s nullglob
        local item
        for item in "$target"/Frameworks/*; do "${sign[@]}" "$item"; done
        shopt -u nullglob
      fi
      cp "$profile" "$target/embedded.mobileprovision"
      "${sign[@]}" --entitlements "$entitlements" "$target"
    }
    bun -e 'const plan = await Bun.file(process.argv[1]).json(); const rows = [...plan.extensions, plan.app]; await Bun.write(process.argv[2], rows.map((row) => [row.path, row.profile, row.entitlements].join("\t")).join("\n") + "\n");' \
      export/sign/plan.json export/sign/targets.tsv
    while IFS=$'\t' read -r target profile entitlements; do
      [[ -n "$target" ]] || continue
      sign_target "$target" "$profile" "$entitlements"
    done < export/sign/targets.tsv
    codesign --verify --deep --strict "$app"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -F 'Authority=Apple Distribution'
    signed_push=$(codesign -d --entitlements :- "$app" | plutil -extract aps-environment raw -)
    [[ $signed_push == production ]]
    verify_app_group() {
      codesign -d --entitlements :- "$1" | python3 -c '
import plistlib, sys
groups = plistlib.loads(sys.stdin.buffer.read()).get("com.apple.security.application-groups")
sys.exit(0 if groups == ["group.xyz.pokebots.mobile"] else "Unexpected signed App Group")
'
    }
    verify_app_group "$app"
    shopt -s nullglob
    extensions=( "$app"/PlugIns/*.appex )
    shopt -u nullglob
    (( ${#extensions[@]} == 2 ))
    for appex in "${extensions[@]}"; do
      codesign --verify --strict "$appex"
      codesign -dv --verbose=4 "$appex" 2>&1 | grep -Fx "TeamIdentifier=$team"
      bundle=$(plutil -extract CFBundleIdentifier raw "$appex/Info.plist")
      ident=$(codesign -d --entitlements :- "$appex" | plutil -extract application-identifier raw -)
      [[ $ident == "$team.$bundle" ]]
      verify_app_group "$appex"
    done
    echo "Verified signed aps-environment: $signed_push"
    echo "Verified signed extensions: ${#extensions[@]}"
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
