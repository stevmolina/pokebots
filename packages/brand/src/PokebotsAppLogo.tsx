/*
 * The Pokebots mark, which a Pokebots build shows in place of the OpenBot mark. `AppLogo` calls it
 * when `POKEBOTS_LANDING_ARTWORK` is on, so the daily upstream merge touches only
 * the two lines that call it there.
 */

/// <reference types="vite/client" />
// The import gives the address that the bundler serves. `new URL(..., import.meta.url)` gave a
// `file://` address in the server-rendered pages of the website, so the image was broken there.
import POKEBOTS_APP_LOGO_URL from "./assets/pokebots/app-logo.webp";

export function PokebotsAppLogo(props: { class: string }) {
  return <img class={props.class} src={POKEBOTS_APP_LOGO_URL} alt="" draggable={false} />;
}
