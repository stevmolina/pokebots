import type { ServerSummary } from "@pokebots/contracts/ipc";
import { ArrowLeft, Check, DropdownMenu, Ellipsis, Input, Plus, Search } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { createMenuSearch } from "../../components/createMenuSearch";
import { useText } from "../../text";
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

/** Only the machine names scroll. All and the directory stay in reach at the ends of the strip. */
function MachineStrip(props: { currentId: string | undefined; children: JSX.Element }) {
  let view: HTMLDivElement | undefined;
  let pills: HTMLDivElement | undefined;
  function measure() {
    if (!view) return;
    const offset = Math.abs(view.scrollLeft);
    view.toggleAttribute("data-fade-start", offset > 1);
    view.toggleAttribute("data-fade-end", offset + view.clientWidth < view.scrollWidth - 1);
  }
  onSettled(() => {
    if (!view || !pills) return;
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    observer.observe(pills);
    return () => observer.disconnect();
  });
  createEffect(
    () => props.currentId,
    () => {
      view?.querySelector("[data-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
    },
  );
  function wheel(event: WheelEvent) {
    if (!view || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    if (view.scrollWidth <= view.clientWidth) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? view.clientWidth
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? view.clientHeight
          : 1;
    event.preventDefault();
    view.scrollLeft += (view.matches(":dir(rtl)") ? -1 : 1) * event.deltaY * unit;
  }
  return (
    <div class="machine-strip" ref={view} onScroll={measure} onWheel={wheel}>
      <div class="machine-strip-pills" ref={pills}>
        {props.children}
      </div>
    </div>
  );
}

/**
 * The machine filter of the account menu: a text pill for "All", then one pill with the name of each
 * machine. The pills scroll sideways when they do not fit. The last button opens a search of all
 * machines, with the button that adds a machine.
 */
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
  const currentId = createMemo(() => servers().find(selected)?.id);
  const results = createMemo(() =>
    servers().filter((s) => nameOf(s).toLowerCase().includes(query().trim().toLowerCase())),
  );
  const search = createMenuSearch({ row: ".machine-result", enter: () => true });
  function select(id: string) {
    if (props.chips) props.chips.onChoose(id);
    else props.menu.onSelect(id);
  }
  function toggleBrowse() {
    setQuery("");
    setBrowse(!browse());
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
                data-current={props.allSelected ? "" : undefined}
                onSelectAfterClose={() => {
                  if (props.menu.allMachines) props.menu.allMachines.onSelect();
                  else props.chips?.onChoose(null);
                }}
              >
                {t("files.type.all")}
              </DropdownMenu.Item>
            </Show>
            <MachineStrip currentId={currentId()}>
              <For each={servers()} keyed={(s) => s.id}>
                {(server) => (
                  <DropdownMenu.Item
                    class="machine-pill"
                    title={nameOf(server())}
                    data-current={selected(server()) ? "" : undefined}
                    data-offline={server().state === "online" ? undefined : ""}
                    onSelectAfterClose={() => select(server().id)}
                  >
                    <span class="machine-pill-name">{shortName(server())}</span>
                  </DropdownMenu.Item>
                )}
              </For>
            </MachineStrip>
            <DropdownMenu.Item
              class="machine-more"
              title={t("sidebar.footer.machines")}
              aria-label={t("sidebar.footer.machines")}
              closeOnSelect={false}
              onSelect={() => {
                setBrowse(true);
                setQuery("");
              }}
            >
              <Ellipsis size={18} aria-hidden="true" />
            </DropdownMenu.Item>
          </div>
        }
      >
        <div class="machine-directory">
          <DropdownMenu.Item closeOnSelect={false} onSelect={toggleBrowse} aria-label={t("common.back")}>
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
              <DropdownMenu.Item
                class="machine-result"
                title={nameOf(server())}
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
