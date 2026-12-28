import { Image } from "expo-image";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import CircleCheck from "lucide-react-native/icons/circle-check";
import { useState } from "react";
import { View } from "react-native";
import { useCSSVariable } from "uniwind";
import { AvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { ConnectorLogo } from "@/features/servers/components/connector-logo";
import { SettingsRow } from "@/features/settings/components/settings-content";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { CATEGORY_LABELS, KIND_SINGULAR_LABELS, type MarketplaceListing } from "../model/marketplace-listings";

/**
 * The picture of a listing: an agent's avatar is round, as in the chat list; an app or a skill has a
 * rounded square, as an app icon. A listing without an image, or one that fails to load, draws the
 * agent's own avatar or the first letter of its name.
 */
export function ListingIcon({ listing, size = 44 }: { listing: MarketplaceListing; size?: number }) {
  const [failed, setFailed] = useState(false);
  const [surface, muted] = useThemeColor(["surface-secondary", "muted"]);
  const radius = listing.kind === "agent" ? size / 2 : Math.round(size * 0.23);
  if (listing.kind === "app" && listing.source === "connector")
    return <ConnectorLogo id={listing.connector} size={size} />;
  if (listing.imageUrl && !failed)
    return (
      <Image
        accessibilityIgnoresInvertColors
        source={{ uri: listing.imageUrl }}
        contentFit="cover"
        recyclingKey={listing.imageUrl}
        style={{ width: size, height: size, borderRadius: radius }}
        onError={() => setFailed(true)}
      />
    );
  if (listing.kind === "agent")
    return <AvatarThumbnail seed={listing.avatarSeed} hue={listing.avatarHue} size={size} />;
  return (
    <View
      className="items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        borderCurve: "continuous",
        backgroundColor: String(surface),
      }}
    >
      <Typography.Paragraph
        style={{ ...typeScale.rowTitle, color: String(muted), fontSize: size * 0.4, lineHeight: size * 0.5 }}
      >
        {listing.name.slice(0, 1).toLocaleUpperCase()}
      </Typography.Paragraph>
    </View>
  );
}

/** The kind and the category of a listing, for the line under its name. */
export function useListingSubtitle(): (listing: MarketplaceListing, showKind: boolean) => string {
  const { t } = useText();
  return (listing, showKind) =>
    [
      showKind ? t(KIND_SINGULAR_LABELS[listing.kind]) : null,
      listing.category ? t(CATEGORY_LABELS[listing.category]) : null,
    ]
      .filter(Boolean)
      .join(" · ");
}

/** One listing in a grouped list. A listing the server has shows a check mark. */
export function ListingRow({
  listing,
  installed,
  showKind,
  onPress,
}: {
  listing: MarketplaceListing;
  installed: boolean;
  showKind: boolean;
  onPress: () => void;
}) {
  const { t } = useText();
  const subtitle = useListingSubtitle()(listing, showKind);
  const success = String(useCSSVariable("--pokebots-success-text"));
  return (
    <SettingsRow
      leading={<ListingIcon listing={listing} size={40} />}
      supportingText={[subtitle, listing.description].filter(Boolean).join(" — ")}
      accessibilityLabel={installed ? t("mobile.marketplace.row.installed", { name: listing.name }) : listing.name}
      trailing={installed ? <CircleCheck color={success} size={20} strokeWidth={2} /> : undefined}
      onPress={onPress}
    >
      <Typography.Paragraph numberOfLines={1} style={typeScale.rowTitle}>
        {listing.name}
      </Typography.Paragraph>
    </SettingsRow>
  );
}
