#!/bin/bash
# Run in a clean, dedicated worktree. Never installs over a local app.
# GitHub runs it from pokebots-apple-release.yml, which sets APPLE_API_KEY_PATH, APPLE_API_KEY_ID and
# APPLE_API_ISSUER (App Store Connect key) and POKEBOTS_IOS_PROFILE (App Store profile name).
# Without them, the script uses the Keychain profile and the Xcode account of this Mac.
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
    if [[ -n "${POKEBOTS_IOS_PROFILE:-}" ]]; then
      # Only the app target gets the profile. As xcodebuild arguments these settings would also
      # reach the pods, which reject a profile.
      ruby -rxcodeproj -e '
        project = Xcodeproj::Project.open("Pokebots.xcodeproj")
        target = project.targets.find { |item| item.name == "Pokebots" } or abort "No Pokebots target"
        target.build_configurations.each do |config|
          config.build_settings.delete_if { |key, _| key.start_with?("CODE_SIGN_IDENTITY", "PROVISIONING_PROFILE") }
          config.build_settings.merge!(
            "CODE_SIGN_STYLE" => "Manual", "CODE_SIGN_IDENTITY" => "Apple Distribution",
            "DEVELOPMENT_TEAM" => ARGV[0], "PROVISIONING_PROFILE_SPECIFIER" => ARGV[1])
        end
        project.save
      ' "$team" "$POKEBOTS_IOS_PROFILE"
      signing=()
    fi
    workspace=( *.xcworkspace )
    [[ ${#workspace[@]} == 1 && -d "$workspace" ]]
    xcodebuild -workspace "$workspace" -scheme Pokebots -configuration Release -destination 'generic/platform=iOS' \
      -derivedDataPath "$PWD/DerivedData" -jobs 3 -archivePath "$PWD/Pokebots.xcarchive" ${signing[@]+"${signing[@]}"} archive
    ;;
  testflight)
    cd apps/mobile/ios
    app=Pokebots.xcarchive/Products/Applications/Pokebots.app
    [[ $(plutil -extract CFBundleIdentifier raw "$app/Info.plist") == xyz.pokebots.mobile ]]
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$team"
    plutil -create xml1 ExportOptions.plist
    plutil -insert method -string app-store-connect ExportOptions.plist
    plutil -insert teamID -string "$team" ExportOptions.plist
    if [[ -n "${POKEBOTS_IOS_PROFILE:-}" ]]; then
      plutil -insert destination -string export ExportOptions.plist
      plutil -insert signingStyle -string manual ExportOptions.plist
      plutil -insert signingCertificate -string 'Apple Distribution' ExportOptions.plist
      plutil -insert manageAppVersionAndBuildNumber -bool false ExportOptions.plist
      plutil -insert provisioningProfiles -json '{}' ExportOptions.plist
      plutil -insert 'provisioningProfiles.xyz\.pokebots\.mobile' -string "$POKEBOTS_IOS_PROFILE" ExportOptions.plist
      xcodebuild -exportArchive -archivePath Pokebots.xcarchive -exportOptionsPlist ExportOptions.plist -exportPath export
      ipa=( export/*.ipa )
      [[ ${#ipa[@]} == 1 && -f "$ipa" ]]
      API_PRIVATE_KEYS_DIR="$(dirname "$APPLE_API_KEY_PATH")" xcrun altool --upload-app --type ios --file "$ipa" \
        --apiKey "$APPLE_API_KEY_ID" --apiIssuer "$APPLE_API_ISSUER"
      exit
    fi
    plutil -insert destination -string upload ExportOptions.plist
    xcodebuild -exportArchive -archivePath Pokebots.xcarchive -exportOptionsPlist ExportOptions.plist \
      -exportPath export -allowProvisioningUpdates
    ;;
  *) echo "Use mac, notarize, ios or testflight (GitHub: mac-build, mac-package, ios-project, ios-archive)" >&2; exit 2 ;;
esac
