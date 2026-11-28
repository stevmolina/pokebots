import { type Href, useRouter } from "expo-router";
import { PreviewGap, PreviewGroup, PreviewHelp, PreviewPage, PreviewRow } from "../components/preview-page";
import { BRIDGED_TEXT } from "../model/preview-bridged-data";

/** The mockup screens, in the order of the feature: link, talk, invite, find it again. */
const SCREENS: { label: string; detail: string; href: Href }[] = [
  { label: "Settings, not linked", detail: "Link to a room", href: "/design-preview/bridged/settings" },
  {
    label: "Settings, linked",
    detail: "Room, servers, invite, unlink",
    href: "/design-preview/bridged/settings-linked",
  },
  { label: "Chat, direction A", detail: "Server name after the sender name", href: "/design-preview/bridged/chat-a" },
  { label: "Chat, direction B", detail: "Server mark on the sender face", href: "/design-preview/bridged/chat-b" },
  { label: "Join from an invite", detail: "Pick a server and agents", href: "/design-preview/bridged/join" },
  { label: "Chat list", detail: "A shared channel row", href: "/design-preview/bridged/list" },
];

/** The entry to the bridged channels mockups: `openbot://design-preview/bridged`. */
export function PreviewBridgedHubScreen() {
  const router = useRouter();
  return (
    <PreviewPage title={BRIDGED_TEXT.hubTitle}>
      <PreviewGap size={8} />
      <PreviewGroup inset={18}>
        {SCREENS.map((screen) => (
          <PreviewRow
            key={screen.label}
            label={screen.label}
            detail={screen.detail}
            onPress={() => router.push(screen.href)}
          />
        ))}
      </PreviewGroup>
      <PreviewHelp>{BRIDGED_TEXT.hubHelp}</PreviewHelp>
    </PreviewPage>
  );
}
