import { For, Show } from "solid-js";
import { ANDROID_APK_AVAILABLE } from "../../lib/android-apk";
import { EXTERNAL_LINK_REL, POKEBOTS_ANDROID_APK_LINK } from "../../lib/landing-links";
import { MOBILE_APP_ORDER, MOBILE_APPS } from "../../lib/mobile-apps";
import { LandingIcon } from "./LandingIcon";
import { useLandingText } from "./LandingText";

/** QR image of each phone store page, in `public/qr/`. A phone camera opens the store directly. */
const QR_SRC = { ios: "/qr/ios.svg", android: "/qr/android.svg" } as const;

/**
 * The phone apps in the hero, under the desktop download buttons. On a computer the QR code is
 * the download; on a phone the store button is, and it opens the store in one tap. Android keeps
 * its APK as a second link while a version has one, for a phone with no Google Play.
 */
export function PhoneDownloadStrip() {
  const landing = useLandingText();
  const text = () => landing().download;
  return (
    <div class="landing-phone-strip">
      <h2 class="landing-phone-strip-title">{text().phoneTitle}</h2>
      <div class="landing-phone-strip-grid">
        <For each={MOBILE_APP_ORDER}>
          {(platform) => {
            const app = MOBILE_APPS[platform];
            return (
              <div class="landing-phone-card" data-download-platform={platform}>
                <img
                  class="landing-phone-qr"
                  src={QR_SRC[platform]}
                  alt={text().phoneQr[platform]}
                  width="104"
                  height="104"
                />
                <div class="landing-phone-card-copy">
                  <h3>{app.label}</h3>
                  <p>{text().phone[platform].description}</p>
                  <div class="landing-phone-card-actions">
                    <a class="landing-phone-store" href={app.href} target="_blank" rel={EXTERNAL_LINK_REL}>
                      {text().phone[platform].action}
                      <LandingIcon name="arrow-up-right" class="landing-download-arrow" />
                    </a>
                    <Show when={platform === "android" && ANDROID_APK_AVAILABLE}>
                      <a class="landing-phone-apk" href={POKEBOTS_ANDROID_APK_LINK}>
                        {text().apk}
                        <LandingIcon name="download" class="landing-download-action-icon" />
                      </a>
                    </Show>
                  </div>
                </div>
              </div>
            );
          }}
        </For>
      </div>
      <p class="landing-phone-strip-hint">{text().phoneHint}</p>
    </div>
  );
}
