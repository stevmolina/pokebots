import { router, useLocalSearchParams } from "expo-router";
import { Button, Spinner, Typography } from "heroui-native";
import Plus from "lucide-react-native/icons/plus";
import { type ReactNode, useRef, useState } from "react";
import { ScrollView, View, type ViewInstance } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PreviewChips } from "@/features/design-preview/components/preview-page";
import { SettingsNote, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { GLASS_CAPSULE_HEIGHT } from "@/shared/components/glass-capsule";
import { LargeTitle, LargeTitleBar, useLargeTitleScroll } from "@/shared/components/large-title";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";
import { ListingRow } from "../components/marketplace-parts";
import { MarketplaceSearchBar } from "../components/marketplace-search-bar";
import {
  byPopularity,
  KIND_LABELS,
  type MarketplaceFilter,
  type MarketplaceKind,
  type MarketplaceListing,
  matchesFilter,
  NO_MARKETPLACE_FILTER,
} from "../model/marketplace-listings";
import {
  type MarketplaceCatalog,
  type MarketplaceInstalled,
  useMarketplaceCatalog,
  useMarketplaceInstalled,
} from "../model/use-marketplace";

/**
 * The order of the kinds in the one list: agents, apps, skills. Inside a kind the most installed come
 * first, so a next catalog page adds rows inside its kind.
 */
const CALM_KIND_ORDER: Record<MarketplaceKind, number> = { agent: 0, app: 1, skill: 2 };

/** The chips: all listings, each kind, and what the server already has. */
const CALM_CHIPS = ["all", "app", "agent", "skill", "installed"] as const;

/**
 * The Marketplace of one server, from the drawer: one list with chips for the kinds. The field at the
 * bottom searches, and its filter menu narrows the list to one kind, one category, or what the server
 * already has.
 */
export function MarketplaceScreen() {
  const { t } = useText();
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const server = useMobileWorkspaceSelector((workspace) => workspace.servers.find((item) => item.id === serverId));
  const canManageMcp = useMobileWorkspaceSelector((workspace) => workspace.canManageMcpServers(serverId));
  const scroll = useLargeTitleScroll();
  const blurTarget = useRef<ViewInstance>(null);
  const insets = useSafeAreaInsets();
  const [filter, setFilter] = useState<MarketplaceFilter>(NO_MARKETPLACE_FILTER);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const catalog = useMarketplaceCatalog({ serverId, query, filter });
  const installed = useMarketplaceInstalled(serverId);
  const title = t("mobile.app.route.marketplace");
  const listing = (item: MarketplaceListing) => {
    // A connector and an MCP server that the user added open their own pages, as on the desktop.
    if (item.kind === "app" && item.source === "connector") {
      router.push({ pathname: "/server-settings/connector", params: { serverId, id: item.connector } });
      return;
    }
    if (item.kind === "app" && item.source === "custom") {
      router.push({ pathname: "/server-settings/mcp-server", params: { serverId, mcpServerId: item.server.id } });
      return;
    }
    // The name goes along, so the sheet has its title before the listing loads.
    router.push({
      pathname: "/marketplace-listing",
      params: { serverId, kind: item.kind, id: item.id, name: item.name },
    });
  };

  // The agents, the skills or the custom MCP servers did not load. The bundled apps still show under it,
  // with a way to retry.
  const loadFailed =
    server && catalog.failed ? (
      <View className="items-center gap-3 px-6 py-4">
        <Typography.Paragraph align="center" className="text-grouped-secondary">
          {t("mobile.marketplace.loadFailed")}
        </Typography.Paragraph>
        <Button variant="secondary" onPress={() => void catalog.refetch()}>
          <Button.Label>{t("common.tryAgain")}</Button.Label>
        </Button>
      </View>
    ) : null;
  let content: ReactNode;
  if (!server) content = <SettingsNote>{t("mobile.server.unavailable")}</SettingsNote>;
  else
    content = (
      <FilteredList
        listings={catalog.listings
          .filter((item) => matchesFilter(item, filter, installed.installed))
          .sort((a, b) => CALM_KIND_ORDER[a.kind] - CALM_KIND_ORDER[b.kind] || byPopularity(a, b))}
        filter={filter}
        pending={catalog.pending}
        more={catalog}
        installed={installed}
        onOpen={listing}
        // Add custom adds an MCP server, as on the desktop. The host refuses it to a user who cannot manage them.
        onAddCustom={
          canManageMcp
            ? () => {
                void haptics.selection();
                router.push({ pathname: "/server-settings/mcp-server", params: { serverId } });
              }
            : undefined
        }
      />
    );

  return (
    <View className="flex-1 bg-sheet">
      <AndroidBlurTarget target={blurTarget} surface="sheet">
        <Animated.ScrollView
          className="flex-1"
          // The side insets go outside the scroll view, as in `LargeTitleScrollView`.
          style={{ marginLeft: insets.left, marginRight: insets.right }}
          contentInsetAdjustmentBehavior={scroll.ownsInset ? "never" : "always"}
          // Android has no content inset, so the content starts below the transparent header. The bottom
          // keeps the last row above the field.
          contentContainerStyle={{
            paddingTop: scroll.ownsInset ? scroll.headerHeight : 0,
            paddingBottom: insets.bottom + GLASS_CAPSULE_HEIGHT + 32,
          }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          onScroll={scroll.onScroll}
        >
          <LargeTitle scroll={scroll} title={title} caption={server?.name} />
          <View className="gap-4 pt-1">
            {server ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <PreviewChips
                  options={CALM_CHIPS.map((id) => ({
                    id,
                    label: t(
                      id === "all"
                        ? "mobile.marketplace.filter.all"
                        : id === "installed"
                          ? "mobile.marketplace.installed"
                          : KIND_LABELS[id],
                    ),
                  }))}
                  value={filter.installed ? "installed" : (filter.kind ?? "all")}
                  onChange={(id) =>
                    setFilter({
                      ...filter,
                      kind: id === "all" || id === "installed" ? null : id,
                      installed: id === "installed",
                    })
                  }
                  paddingX={14}
                />
              </ScrollView>
            ) : null}
            {loadFailed}
            {content}
          </View>
        </Animated.ScrollView>
      </AndroidBlurTarget>
      <LargeTitleBar scroll={scroll} title={title} surface="sheet" blurTarget={blurTarget} />
      {server ? (
        <MarketplaceSearchBar
          query={query}
          onQueryChange={setQuery}
          filter={filter}
          onFilterChange={setFilter}
          focused={focused}
          onFocusedChange={setFocused}
        />
      ) : null}
    </View>
  );
}

function FilteredList({
  listings,
  filter,
  pending,
  more,
  installed,
  onOpen,
  onAddCustom,
}: {
  listings: MarketplaceListing[];
  filter: MarketplaceFilter;
  pending: boolean;
  /** The next catalog page, as the desktop "Load more". */
  more: Pick<MarketplaceCatalog, "hasMore" | "loadingMore" | "loadMoreFailed" | "loadMore">;
  installed: MarketplaceInstalled;
  onOpen: (listing: MarketplaceListing) => void;
  /** Opens the form of a new MCP server. The Apps list shows it. */
  onAddCustom?: () => void;
}) {
  const { t } = useText();
  return (
    <View className="gap-3 px-4">
      {filter.kind === "app" && onAddCustom ? (
        <SettingsSection>
          <SettingsRow disclosure={false} leading={<RowIcon icon={Plus} tone="accent" />} onPress={onAddCustom}>
            <Typography.Paragraph className="text-accent">{t("mobile.marketplace.app.addCustom")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
      {listings.length > 0 ? (
        <SettingsSection>
          {listings.map((item) => (
            <ListingRow
              key={`${item.kind}:${item.id}`}
              listing={item}
              installed={installed.installed(item)}
              showKind={filter.kind === null}
              onPress={() => onOpen(item)}
            />
          ))}
        </SettingsSection>
      ) : pending ? (
        <Spinner className="self-center" />
      ) : (
        <SettingsNote>{t("mobile.marketplace.empty")}</SettingsNote>
      )}
      {more.loadMoreFailed ? <SettingsNote>{t("mobile.marketplace.loadFailed")}</SettingsNote> : null}
      {more.hasMore ? (
        <Button
          variant="secondary"
          className="self-center"
          isDisabled={more.loadingMore}
          onPress={() => void more.loadMore()}
        >
          <Button.Label>{t("mobile.marketplace.loadMore")}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
