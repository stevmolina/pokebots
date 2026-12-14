import type { ServerSummary } from "@pokebots/contracts/ipc";
import {
  ArrowLeft,
  Bot,
  BriefcaseBusiness,
  Check,
  Cloud,
  Code,
  Compass,
  DropdownMenu,
  Ellipsis,
  FlaskConical,
  Heart,
  Input,
  Layers,
  MotionTooltip,
  Plus,
  RotateCcw,
  Search,
  Server,
} from "@pokebots/ui";
import { Dynamic } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { createMenuSearch } from "../../components/createMenuSearch";
import { useText } from "../../text";
import { ServerMark } from "../servers/ServerRail";
import type { SidebarProps } from "./sidebar-types";

const choices = [
  { key: "cloud", icon: Cloud, label: "sidebar.icon.cloud", match: /personal|cloud/i },
  { key: "work", icon: BriefcaseBusiness, label: "sidebar.icon.work", match: /work|office|business|team/i },
  { key: "compass", icon: Compass, label: "sidebar.icon.compass", match: /travel|map|navigation/i },
  { key: "robot", icon: Bot, label: "sidebar.icon.robot", match: /bot|agent/i },
  { key: "code", icon: Code, label: "sidebar.icon.code", match: /dev|code|build/i },
  { key: "lab", icon: FlaskConical, label: "sidebar.icon.lab", match: /lab|test|staging/i },
  { key: "heart", icon: Heart, label: "sidebar.icon.heart", match: /home|family/i },
  { key: "server", icon: Server, label: "sidebar.icon.server", match: /server|host/i },
] as const;
type Choice = (typeof choices)[number];
// Keep duplicate names distinct without showing host addresses or changing a server's name.
function machineLabels(servers: readonly ServerSummary[]) {
  const groups = new Map<string, string[]>();
  for (const server of servers) {
    const group = groups.get(server.name) ?? [];
    group.push(server.id);
    groups.set(server.name, group);
  }
  const labels = new Map<string, string>();
  for (const [name, ids] of groups) {
    if (ids.length < 2) continue;
    for (const [index, id] of ids.sort().entries()) labels.set(id, `${name} (${index + 1})`);
  }
  return labels;
}

export function MachineDock(props: {
  menu: NonNullable<SidebarProps["serverMenu"]>;
  chips: SidebarProps["machineChips"];
  icons: SidebarProps["machineIcons"];
  allSelected: boolean;
}) {
  const { t } = useText();
  const [browse, setBrowse] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [editId, setEditId] = createSignal<string | null>(null);
  const [preview, setPreview] = createSignal<Choice | null>(null);
  const servers = () => props.menu.servers;
  const duplicates = createMemo(() => machineLabels(servers()));
  const nameOf = (server: ServerSummary) => duplicates().get(server.id) ?? server.name;
  const shortName = (server: ServerSummary) =>
    nameOf(server)
      .replace(/\s+VPS$/i, "")
      .trim() || server.name;
  const editing = createMemo(() => servers().find((s) => s.id === editId()));
  const selected = (server: ServerSummary) => !props.allSelected && server.active;
  const expanded = (server: ServerSummary) => (editing() ? editing()?.id === server.id : selected(server));
  const shortcuts = createMemo(() => {
    const first = servers().slice(0, 3);
    const current = servers().find(expanded);
    if (current && !first.some((s) => s.id === current.id)) first[2] = current;
    return first;
  });
  const results = createMemo(() =>
    servers().filter((s) => nameOf(s).toLowerCase().includes(query().trim().toLowerCase())),
  );
  const search = createMenuSearch({ row: ".machine-result", enter: () => true });
  function custom(server: ServerSummary) {
    const key = props.icons?.read(server.id);
    return choices.find((choice) => choice.key === key);
  }
  // Match names on the device. Give unrecognized names different marks in sidebar order.
  const suggestions = createMemo(() => {
    const icons = new Map<string, Choice>();
    const unused = new Set(choices);
    for (const server of servers()) {
      if (server.logoUrl || server.appearance) continue;
      const match = choices.find((choice) => choice.match.test(server.name));
      if (match) {
        icons.set(server.id, match);
        unused.delete(match);
      }
    }
    for (const server of servers()) {
      if (server.logoUrl || server.appearance || icons.has(server.id)) continue;
      const next = unused.values().next().value ?? choices[7];
      icons.set(server.id, next);
      unused.delete(next);
    }
    return icons;
  });
  const automatic = (server: ServerSummary) => suggestions().get(server.id) ?? null;
  const choice = (server: ServerSummary) => custom(server) ?? automatic(server);
  const display = (server: ServerSummary) => (editing()?.id === server.id ? preview() : null) ?? choice(server);
  const mark = (server: ServerSummary) => (
    <Show when={display(server)} fallback={<ServerMark server={server} />}>
      {(item) => <Dynamic component={item().icon} size={19} aria-hidden="true" />}
    </Show>
  );
  function edit(id: string | null) {
    setPreview(null);
    setEditId(id);
  }
  function save(server: ServerSummary, icon: Choice | null) {
    props.icons?.write(server.id, icon?.key ?? null);
    edit(null);
  }
  function select(id: string) {
    if (props.chips) props.chips.onChoose(id);
    else props.menu.onSelect(id);
  }
  function toggleBrowse() {
    setQuery("");
    setBrowse(!browse());
  }
  const hasAll = () => servers().length > 1 && Boolean(props.menu.allMachines || props.chips);
  return (
    <div class="machine-dock">
      <Show when={editing()}>
        {(server) => (
          <>
            <DropdownMenu.Item closeOnSelect={false} onSelect={() => edit(null)} aria-label={t("common.back")}>
              <ArrowLeft size={15} />
              <span class="sidebar-footer-menu-label">{nameOf(server())}</span>
              <span class="ui-menu-trailing">{t("sidebar.icon.choose")}</span>
            </DropdownMenu.Item>
            <div class="machine-palette" onPointerLeave={() => setPreview(null)}>
              <For each={choices}>
                {(item) => (
                  <DropdownMenu.Item
                    closeOnSelect={false}
                    aria-label={t(item.label)}
                    title={t(item.label)}
                    data-current={choice(server()) === item ? "" : undefined}
                    onPointerEnter={() => setPreview(item)}
                    onFocus={() => setPreview(item)}
                    onBlur={() => setPreview(null)}
                    onSelect={() => save(server(), item)}
                  >
                    <Dynamic component={item.icon} size={18} aria-hidden="true" />
                  </DropdownMenu.Item>
                )}
              </For>
            </div>
            <DropdownMenu.Item closeOnSelect={false} onSelect={() => save(server(), null)}>
              <RotateCcw size={14} />
              <span>{t("sidebar.icon.reset")}</span>
              <Show when={automatic(server())}>
                {(item) => <span class="ui-menu-trailing">{t(item().label)}</span>}
              </Show>
            </DropdownMenu.Item>
          </>
        )}
      </Show>
      <Show
        when={browse() && !editing()}
        fallback={
          <div class="machine-shortcuts">
            <Show when={hasAll()}>
              <MotionTooltip content={t("server.allMachines.all")} placement="top">
                <DropdownMenu.Item
                  aria-label={t("server.allMachines.title")}
                  data-current={props.allSelected && !editing() ? "" : undefined}
                  onSelectAfterClose={() => {
                    if (props.menu.allMachines) props.menu.allMachines.onSelect();
                    else props.chips?.onChoose(null);
                  }}
                >
                  <Layers size={19} />
                  <Show when={props.allSelected && !editing()}>
                    <span>{t("files.type.all")}</span>
                  </Show>
                </DropdownMenu.Item>
              </MotionTooltip>
            </Show>
            <For each={shortcuts()} keyed={(s) => s.id}>
              {(server) => {
                const editable = () => Boolean(props.icons && (selected(server()) || editing()));
                const title = () =>
                  editable() ? t("sidebar.icon.change", { name: nameOf(server()) }) : nameOf(server());
                return (
                  <MotionTooltip content={title()} placement="top" suppressed={editing()?.id === server().id}>
                    <DropdownMenu.Item
                      aria-label={title()}
                      data-current={expanded(server()) ? "" : undefined}
                      closeOnSelect={!editable()}
                      onContextMenu={(event) => {
                        if (props.icons) {
                          event.preventDefault();
                          edit(server().id);
                        }
                      }}
                      onSelectAfterClose={() => {
                        if (editable()) edit(editing()?.id === server().id ? null : server().id);
                        else select(server().id);
                      }}
                    >
                      {mark(server())}
                      <Show when={expanded(server())}>
                        <span>{shortName(server())}</span>
                      </Show>
                    </DropdownMenu.Item>
                  </MotionTooltip>
                );
              }}
            </For>
            <DropdownMenu.Item
              title={t("sidebar.footer.machines")}
              aria-label={t("sidebar.footer.machines")}
              closeOnSelect={false}
              onSelect={() => {
                edit(null);
                setBrowse(true);
                setQuery("");
              }}
            >
              <Ellipsis size={19} />
            </DropdownMenu.Item>
          </div>
        }
      >
        <div class="machine-directory">
          <DropdownMenu.Item closeOnSelect={false} onSelect={toggleBrowse} aria-label={t("common.back")}>
            <ArrowLeft size={15} />
            {t("sidebar.footer.machines")}
          </DropdownMenu.Item>
          <Show when={props.menu.onAdd}>
            {(add) => (
              <DropdownMenu.Item
                aria-label={t("sidebar.footer.addMachine")}
                title={t("sidebar.footer.addMachine")}
                onSelectAfterClose={() => add()()}
              >
                <Plus size={16} />
              </DropdownMenu.Item>
            )}
          </Show>
        </div>
        <div class="ui-search-select-search">
          <Search aria-hidden="true" />
          <Input
            ref={search.bindField}
            class="ui-search-select-input"
            aria-label={t("common.search")}
            placeholder={t("common.search")}
            value={query()}
            onValueChange={setQuery}
            onKeyDown={search.onFieldKey}
          />
        </div>
        <div class="machine-results" ref={search.bindList}>
          <For
            each={results()}
            keyed={(s) => s.id}
            fallback={<DropdownMenu.Item disabled>{t("common.noMatches")}</DropdownMenu.Item>}
          >
            {(server) => (
              <div class="machine-directory">
                <DropdownMenu.Item
                  class="machine-result"
                  title={nameOf(server())}
                  onSelectAfterClose={() => select(server().id)}
                >
                  <span class="machine-status" data-online={server().state === "online" ? "" : undefined} />
                  <span class="sidebar-footer-menu-label">{nameOf(server())}</span>
                  <Show when={selected(server())}>
                    <Check size={14} />
                  </Show>
                </DropdownMenu.Item>
                <Show when={props.icons}>
                  <DropdownMenu.Item
                    closeOnSelect={false}
                    title={t("sidebar.icon.change", { name: nameOf(server()) })}
                    aria-label={t("sidebar.icon.change", { name: nameOf(server()) })}
                    onSelect={() => edit(server().id)}
                  >
                    {mark(server())}
                  </DropdownMenu.Item>
                </Show>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
