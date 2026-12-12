import { Sidebar } from "@pokebots/ui/features/sidebar/Sidebar";
import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { createMachineIcons } from "../src/features/sidebar/machine-icons";
import { STORY_SERVERS } from "./fixtures";
import sidebarMeta, { UnifiedRows } from "./Sidebar.stories";
import { storySidebarPages } from "./sidebar-pages-story";

const meta = {
  title: "Navigation/Machine dock",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;
export default meta;
function DockStory() {
  const [active, setActive] = createSignal("demo-0");
  const menu = UnifiedRows.args?.serverMenu;
  const icons = createMachineIcons();
  const names = ["Personal VPS", "Work", "Travel", "Development server with a long name", "Lab", "Lab", "Archive"];
  return (
    <div style={{ width: "300px", height: "100vh", display: "grid", "grid-template-rows": "minmax(0,1fr)" }}>
      <Sidebar
        {...sidebarMeta.args}
        {...UnifiedRows.args}
        machineIcons={icons}
        pages={storySidebarPages({
          account: { name: "Alex", email: "alex@example.com", avatarUrl: null },
          onSignOut: () => setActive(""),
        })}
        serverMenu={
          menu && {
            ...menu,
            onSelect: (id) => setActive(id),
            allMachines: { active: !active(), onSelect: () => setActive("") },
            servers: names.map((name, index) => ({
              ...STORY_SERVERS[0],
              id: `demo-${index}`,
              name,
              active: active() === `demo-${index}`,
              state: index % 2 ? "online" : "offline",
            })),
          }
        }
      />
    </div>
  );
}
export const ManyMachines: StoryObj<typeof meta> = { render: () => <DockStory /> };
