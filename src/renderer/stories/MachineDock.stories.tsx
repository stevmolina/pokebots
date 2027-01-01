import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_SERVERS } from "./fixtures";
import sidebarMeta, { UnifiedRows } from "./Sidebar.stories";
import { storySidebarPages } from "./sidebar-pages-story";

const meta = {
  title: "Navigation/Machine dock",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;
export default meta;
function DockStory(props: { missing?: boolean }) {
  const [active, setActive] = createSignal("");
  const [action, setAction] = createSignal("");
  const menu = UnifiedRows.args?.serverMenu;
  const names = ["MacBook", "Resorsi", "Personal VPS", "Development server with a long name", "Lab", "Lab", "Archive"];
  return (
    <div
      style={{
        width: "300px",
        height: "100vh",
        display: "grid",
        "grid-template-rows": "minmax(0,1fr)",
        padding: "0 12px",
      }}
    >
      <output class="sr-only">{action()}</output>
      <Sidebar
        {...sidebarMeta.args}
        {...UnifiedRows.args}
        pages={storySidebarPages({
          account: { name: "Alex", email: "alex@example.com", avatarUrl: null },
          accountRoomsCode: props.missing ? undefined : "7K3M-Q9TD",
          usageRows: props.missing
            ? []
            : [
                {
                  provider: "codex",
                  accountId: null,
                  name: "Codex",
                  remainingPercent: 38,
                  tone: "neutral",
                  windows: [
                    {
                      label: "5 hours",
                      remainingPercent: 10,
                      tone: "warning",
                      durationMins: 300,
                      resetsAt: null,
                      resetsAtLabel: null,
                    },
                    {
                      label: "Weekly",
                      remainingPercent: 38,
                      tone: "neutral",
                      durationMins: 10080,
                      resetsAt: null,
                      resetsAtLabel: null,
                    },
                  ],
                  ringWindows: [],
                  reportsUsage: true,
                  sharedQuotaWith: null,
                },
              ],
          onUsage: () => setAction("Usage opened"),
          onSettings: () => setAction("Settings opened"),
          onMobileApp: () => setAction("Phone opened"),
          onIndependent: () => setAction("Independent servers opened"),
          accountSwitcher: props.missing
            ? undefined
            : {
                listSavedAccounts: async () => [
                  { id: "alex", name: "Alex", email: "alex@example.com" },
                  { id: "sam", name: "Sam", email: "sam@example.com" },
                ],
                switchAccount: async () => {
                  setAction("Account switched");
                },
                addAccount: () => setAction("Add account opened"),
              },
          onAddAccount: props.missing ? () => setAction("Add account opened") : undefined,
          onSignOut: () => setAction("Signed out"),
        })}
        serverMenu={
          menu && {
            ...menu,
            onSelect: (id) => setActive(id),
            onAdd: () => setAction("Add machine opened"),
            allMachines: { active: !active(), onSelect: () => setActive("") },
            servers: names.map((name, index) => ({
              ...STORY_SERVERS[0],
              id: `demo-${index}`,
              name,
              active: active() === `demo-${index}`,
              kind: index === 0 ? "local" : "remote",
              hosted: index === 1,
              logoUrl:
                index === names.length - 1
                  ? new URL("../src/assets/pokebots-logo-production.png", import.meta.url).href
                  : null,
              state: "online",
            })),
          }
        }
      />
    </div>
  );
}
export const ManyMachines: StoryObj<typeof meta> = { render: () => <DockStory /> };
export const MissingDetails: StoryObj<typeof meta> = { render: () => <DockStory missing /> };
