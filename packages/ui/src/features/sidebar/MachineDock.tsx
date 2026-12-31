import type { ServerSummary } from "@pokebots/contracts/ipc";
import { ArrowLeft, Check, DropdownMenu, Ellipsis, Input, Plus, Search } from "@pokebots/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { createMenuSearch } from "../../components/createMenuSearch";
import { useText } from "../../text";
import { AllMachinesMark } from "../servers/MachineIcon";
import { ServerMark } from "../servers/ServerRail";
import type { SidebarProps } from "./sidebar-types";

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

const MACHINE_SHORTCUTS = 3;

/** One-tap machine filters and a searchable directory for all machines. */
export function MachineDock(props: {
  menu: NonNullable<SidebarProps["serverMenu"]>;
  chips: SidebarProps["machineChips"];
  allSelected: boolean;
  filter?: string | null | undefined;
}) {
  const { t } = useText();
  const [browse, setBrowse] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const servers = () => props.menu.servers;
  const duplicates = createMemo(() => machineLabels(servers()));
  const nameOf = (server: ServerSummary) => duplicates().get(server.id) ?? server.name;
  const shortName = (server: ServerSummary) =>
    nameOf(server)
      .replace(/\s+VPS$/i, "")
      .trim() || server.name;
  const selected = (server: ServerSummary) =>
    !props.allSelected && (props.filter ? server.id === props.filter : server.active);
  const shortcuts = createMemo(() => {
    const visible = servers().slice(0, MACHINE_SHORTCUTS);
    const current = servers().find(selected);
    if (current && !visible.includes(current)) visible[MACHINE_SHORTCUTS - 1] = current;
    return visible;
  });
  const results = createMemo(() =>
    servers().filter((s) => nameOf(s).toLowerCase().includes(query().trim().toLowerCase())),
  );
  const search = createMenuSearch({ row: ".machine-result", enter: () => true });
  function select(id: string) {
    if (props.chips) props.chips.onChoose(id);
    else props.menu.onSelect(id);
  }
  let moreButton: HTMLElement | undefined;
  let searchField: HTMLInputElement | undefined;
  function focusAfterRowsChange(element: HTMLElement | undefined) {
    // The menu restores its highlighted row when the collection changes.
    requestAnimationFrame(() => element?.focus({ preventScroll: true }));
  }
  function changeQuery(value: string) {
    setQuery(value);
    if (document.activeElement === searchField) focusAfterRowsChange(searchField);
  }
  function closeDirectory() {
    setBrowse(false);
    requestAnimationFrame(() => focusAfterRowsChange(moreButton));
  }
  const hasAll = () => servers().length > 0 && Boolean(props.menu.allMachines || props.chips);
  return (
    <div class="machine-dock">
      <Show
        when={browse()}
        fallback={
          <div class="machine-shortcuts">
            <Show when={hasAll()}>
              <DropdownMenu.Item
                class="machine-pill"
                aria-label={t("server.allMachines.title")}
                aria-current={props.allSelected ? "true" : undefined}
                onSelectAfterClose={() => {
                  if (props.menu.allMachines) props.menu.allMachines.onSelect();
                  else props.chips?.onChoose(null);
                }}
              >
                <AllMachinesMark />
                <span class="machine-pill-name">{t("files.type.all")}</span>
              </DropdownMenu.Item>
            </Show>
            <For each={shortcuts()} keyed={(server) => server.id}>
              {(server) => (
                <DropdownMenu.Item
                  class="machine-pill"
                  aria-label={nameOf(server())}
                  title={nameOf(server())}
                  aria-current={selected(server()) ? "true" : undefined}
                  data-offline={server().state === "online" ? undefined : ""}
                  onSelectAfterClose={() => select(server().id)}
                >
                  <ServerMark server={server()} />
                  <span class="machine-pill-name">{shortName(server())}</span>
                </DropdownMenu.Item>
              )}
            </For>
            <Show when={servers().length > MACHINE_SHORTCUTS || props.menu.onAdd}>
              <DropdownMenu.Item
                ref={(element) => {
                  moreButton = element;
                }}
                class="machine-more"
                title={t("sidebar.footer.machines")}
                aria-label={t("sidebar.footer.machines")}
                closeOnSelect={false}
                onSelect={() => {
                  setQuery("");
                  setBrowse(true);
                }}
              >
                <Ellipsis size={18} aria-hidden="true" />
              </DropdownMenu.Item>
            </Show>
          </div>
        }
      >
        <div class="machine-directory">
          <DropdownMenu.Item closeOnSelect={false} onSelect={closeDirectory} aria-label={t("common.back")}>
            <ArrowLeft size={15} aria-hidden="true" />
            {t("sidebar.footer.machines")}
          </DropdownMenu.Item>
          <Show when={props.menu.onAdd}>
            {(add) => (
              <DropdownMenu.Item
                aria-label={t("sidebar.footer.addMachine")}
                title={t("sidebar.footer.addMachine")}
                onSelectAfterClose={() => add()()}
              >
                <Plus size={16} aria-hidden="true" />
              </DropdownMenu.Item>
            )}
          </Show>
        </div>
        <div class="ui-search-select-search">
          <Search aria-hidden="true" />
          <Input
            ref={(field) => {
              searchField = field;
              search.bindField(field);
              focusAfterRowsChange(field);
            }}
            class="ui-search-select-input"
            aria-label={t("common.search")}
            placeholder={t("common.search")}
            value={query()}
            onValueChange={changeQuery}
            onKeyDown={search.onFieldKey}
          />
        </div>
        <div
          class="machine-results"
          ref={search.bindList}
          style={{ "--machine-result-count": Math.max(1, servers().length) }}
        >
          <For
            each={results()}
            keyed={(s) => s.id}
            fallback={<DropdownMenu.Item disabled>{t("common.noMatches")}</DropdownMenu.Item>}
          >
            {(server) => (
              <DropdownMenu.Item
                class="machine-result"
                title={nameOf(server())}
                aria-current={selected(server()) ? "true" : undefined}
                onSelectAfterClose={() => select(server().id)}
              >
                <span class="machine-status" data-online={server().state === "online" ? "" : undefined} />
                <span class="sidebar-footer-menu-label">{nameOf(server())}</span>
                <Show when={selected(server())}>
                  <Check size={14} aria-hidden="true" />
                </Show>
              </DropdownMenu.Item>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
