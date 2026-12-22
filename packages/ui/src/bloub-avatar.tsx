import { BloubBot } from "@norbert_bodziony/bloub";
import { bloubAvatarProfile } from "@pokebots/brand/bloub-avatar";
import { POKEBOTS_LANDING_ARTWORK, pokebotsDefaultPortrait } from "@pokebots/brand/pokebots-avatar";
import type { AvatarColor, AvatarHue } from "@pokebots/contracts/ipc";
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { mascotImage } from "./features/agents/mascot-color";
import { mascotForSeed } from "./features/agents/pokebots-mascots";
import { POKEBOTS_PORTRAIT_IMAGES } from "./features/agents/pokebots-portraits";

/**
 * When an avatar animates, which is a performance decision and not a state one: `hover` and `idle`
 * rest until a pointer or focus reaches them, `always` runs. What the avatar *expresses* is its
 * `AvatarMood` - see `@pokebots/brand/bloub-avatar-motion`.
 */
export type AvatarMotion = "hover" | "always" | "idle";
export {
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  AVATAR_HUE_CHOICES,
  AVATAR_STYLES,
  type AvatarColorChoice,
  type AvatarStyle,
  avatarArtworkColor,
  avatarColorChoices,
  avatarDefaultSeed,
  avatarHeadColor,
  avatarHueForColor,
  avatarHueSwatch,
  avatarSeedForFace,
  avatarStyleForSeed,
  type BloubAvatarProfile,
  bloubAvatarProfile,
  isAvatarArtworkColorChoice,
  isAvatarColorChoice,
  SUPPORTED_AVATAR_SILHOUETTES,
  type SupportedAvatarSilhouetteId,
} from "@pokebots/brand/bloub-avatar";
export {
  type AvatarMood,
  avatarMoodIsBusy,
  avatarMoodPresentation,
  SHAPE_SAFE_STATES,
  type ShapeSafeStateId,
} from "@pokebots/brand/bloub-avatar-motion";

export function createStaticAvatarSvg(
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null = null,
): SVGSVGElement {
  const portrait = POKEBOTS_LANDING_ARTWORK
    ? pokebotsDefaultPortrait(seed, bloubAvatarProfile(seed, hue, color).color)
    : null;
  if (portrait) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const image = document.createElementNS("http://www.w3.org/2000/svg", "image");
    const mascot = mascotForSeed(seed);
    image.setAttribute("href", mascot?.src ?? POKEBOTS_PORTRAIT_IMAGES[portrait]);
    if (mascot && (color || hue !== null))
      void mascotImage(mascot, bloubAvatarProfile(seed, hue, color).color).then((url) =>
        image.setAttribute("href", url),
      );
    image.setAttribute("width", "100");
    image.setAttribute("height", "100");
    svg.appendChild(image);
    return svg;
  }
  const host = document.createElement("span");
  const dispose = mountStaticAvatar(host, seed, hue, color);
  const svg = host.querySelector("svg");
  if (!svg) {
    dispose();
    throw new Error("Bloub did not render an SVG avatar.");
  }
  const result = svg.cloneNode(true);
  if (!(result instanceof SVGSVGElement)) {
    dispose();
    throw new Error("Bloub did not clone an SVG avatar.");
  }
  dispose();
  return result;
}

function mountStaticAvatar(
  host: HTMLElement,
  seed: string,
  hue: AvatarHue | null,
  color: AvatarColor | null,
): () => void {
  const profile = bloubAvatarProfile(seed, hue, color);
  const dispose = render(
    () => (
      <BloubBot
        size={100}
        shape={profile.shape}
        color={profile.color}
        expression={profile.expression}
        frozenAt={0}
        ariaLabel=""
      />
    ),
    host,
  );
  flush();
  const svg = host.querySelector("svg");
  if (!svg) {
    dispose();
    throw new Error("Bloub did not render an SVG avatar.");
  }
  svg.removeAttribute("role");
  svg.removeAttribute("aria-label");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  return dispose;
}
