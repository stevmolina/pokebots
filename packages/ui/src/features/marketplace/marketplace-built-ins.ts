import type { IntegrationFailureReason, IntegrationStatusState } from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import type { MarketplaceApp } from "./marketplace-model";

/**
 * The integrations that every agent of a host gets through the Pokebots account: Second Brain and Rooms
 * as built-in MCP servers, and Agent Computer as the `computer_*` tools. The host signs in to them, so
 * the person does not connect them one by one.
 */
export type BuiltInId = "brain" | "rooms" | "computer";

// The manual Second Brain connection in the Marketplace catalog.
export const SECOND_BRAIN_MARKETPLACE_SLUG = "second-brain";

export const BUILT_IN_IDS: readonly BuiltInId[] = ["brain", "rooms", "computer"];

/** One built-in integration and whether it works now, from the host's integration status. */
export interface MarketplaceBuiltIn {
  id: BuiltInId;
  state: IntegrationStatusState;
  reason?: IntegrationFailureReason | undefined;
  /** Milliseconds since the epoch of the last failure. */
  failedAt?: number | undefined;
}

/** The built-in integrations of the host on screen, and where each one goes. */
export interface MarketplaceBuiltIns {
  /** Empty until the first read answers. */
  items: () => readonly MarketplaceBuiltIn[];
  /** The host is a joined server: its owner signs in, not this person. */
  remote: () => boolean;
  /** Opens the page of an integration: the Brain page, the Rooms page, Cloud computers. Absent: no page. */
  open?: ((id: BuiltInId) => void) | undefined;
  /** Whether `open` has a page for this integration here. */
  canOpen: (id: BuiltInId) => boolean;
  /** Opens the Pokebots account sign-in. Absent: this client cannot sign the host in. */
  signIn?: (() => void) | undefined;
}

const BUILT_IN_ORIGINS = {
  brain: "https://brain.mcpbox.dev",
  rooms: "https://rooms.mcpbox.dev",
  computer: "https://computer.mcpbox.dev",
} as const satisfies Record<BuiltInId, string>;

export const BUILT_IN_NAME = {
  brain: "marketplace.builtIn.brain.name",
  rooms: "marketplace.builtIn.rooms.name",
  computer: "marketplace.builtIn.computer.name",
} as const satisfies Record<BuiltInId, AppTextKey>;

export const BUILT_IN_TAGLINE = {
  brain: "marketplace.builtIn.brain.tagline",
  rooms: "marketplace.builtIn.rooms.tagline",
  computer: "marketplace.builtIn.computer.tagline",
} as const satisfies Record<BuiltInId, AppTextKey>;

/**
 * The integration whose server an address reaches, or `null`. The account fragment of a built-in row
 * and the path do not matter: any row on the same origin gives the same tools.
 */
export function builtInOfUrl(url: string): BuiltInId | null {
  const origin = URL.parse(url)?.origin;
  if (!origin) return null;
  for (const id of BUILT_IN_IDS) if (BUILT_IN_ORIGINS[id] === origin) return id;
  return null;
}

/** The integration that a catalog app or a custom server reaches, or `null` for any other app. */
export function builtInOfApp(app: MarketplaceApp): BuiltInId | null {
  if (app.kind === "custom") return app.server.transport === "http" ? builtInOfUrl(app.server.url) : null;
  if (app.kind !== "plugin") return null;
  for (const entry of app.plugin.apps) {
    const id = entry.server.transport === "http" && entry.server.url ? builtInOfUrl(entry.server.url) : null;
    if (id) return id;
  }
  return null;
}

/**
 * The host gives agents the built-in integration now. A failed last call still gives it, so a saved
 * row on the same server stays replaced. Signed out or unavailable: the saved row is used.
 */
export function builtInActive(entry: MarketplaceBuiltIn | undefined): boolean {
  return entry?.state === "connected" || entry?.state === "error";
}

/** The built-in integration of an app, when the host gives it now. */
export function activeBuiltInOf(
  builtIns: MarketplaceBuiltIns | undefined,
  app: MarketplaceApp,
): MarketplaceBuiltIn | undefined {
  const id = builtInOfApp(app);
  if (!id || !builtIns) return undefined;
  const entry = builtIns.items().find((item) => item.id === id);
  return builtInActive(entry) ? entry : undefined;
}

/**
 * A saved app that the built-in one replaces: a catalog app that the host holds, or a custom server,
 * on the same server. Agents get the built-in tools, and the saved row stays until the person removes it.
 */
export function replacedByBuiltIn(builtIns: MarketplaceBuiltIns | undefined, app: MarketplaceApp) {
  const held = app.kind === "custom" || (app.kind === "plugin" && app.status !== "idle");
  return held ? activeBuiltInOf(builtIns, app) : undefined;
}

/** The rows that the Built in section shows. None when the host has no account integrations. */
export function shownBuiltIns(items: readonly MarketplaceBuiltIn[]): readonly MarketplaceBuiltIn[] {
  return items.some((item) => item.state !== "unavailable") ? items : [];
}

/** The short reason of a failure. A reason that this build does not know is a general failure. */
export function builtInReasonKey(reason: IntegrationFailureReason | undefined): AppTextKey {
  switch (reason) {
    case "token":
      return "marketplace.builtIn.reason.token";
    case "rejected":
      return "marketplace.builtIn.reason.rejected";
    case "unreachable":
      return "marketplace.builtIn.reason.unreachable";
    default:
      return "marketplace.builtIn.reason.server";
  }
}
