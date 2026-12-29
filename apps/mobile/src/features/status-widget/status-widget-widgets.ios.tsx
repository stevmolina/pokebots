import { AccessoryWidgetBackground, HStack, Link, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  containerBackground,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  privacySensitive,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type Widget, type WidgetEnvironment } from "expo-widgets";
import type { StatusWidgetBridge, StatusWidgetProps, StatusWidgetRow } from "./model/status-widget-state";
import { STATUS_WIDGET_NAME } from "./model/status-widget-target";

/**
 * Home Screen and Lock Screen layouts. The widget directive runs this in the extension, so every
 * value it needs is declared inside it. iPhone 14 uses every family except the extra-large size.
 * iPad Air 5 uses that size too. Lock Screen sizes show counts only.
 */
function statusWidgetLayout(props: StatusWidgetProps, environment: WidgetEnvironment) {
  "widget";
  const secondary = { type: "hierarchical", style: "secondary" } as const;
  const family = environment.widgetFamily ?? "systemMedium";
  const tinted = environment.widgetRenderingMode === "accented" || environment.widgetRenderingMode === "vibrant";
  let background = "#F2F2F7";
  if (tinted) background = "#00000000";
  else if (environment.colorScheme === "dark") background = "#1C1C1E";
  const lock = family.indexOf("accessory") === 0;
  const wide = family === "systemExtraLarge" ? 3 : 2;
  const compact = family === "systemSmall";
  const size = lock || compact ? 13 : 15;
  const section = (name: StatusWidgetRow["section"]) => {
    const chosen: StatusWidgetRow[] = [];
    for (const item of props.rows) {
      if (item.section !== name) continue;
      chosen.push(item);
      if (chosen.length === wide) break;
    }
    return chosen;
  };
  const line = (label: string, url: string) =>
    label ? (
      <Link destination={url}>
        <Text modifiers={[font({ size, weight: "semibold" }), lineLimit(1)]}>{label}</Text>
      </Link>
    ) : null;
  const named = (item: StatusWidgetRow) => (
    <Link key={item.key} destination={item.url}>
      <VStack alignment="leading" spacing={2}>
        <HStack spacing={8}>
          <Text modifiers={[font({ size: 15, weight: "semibold" }), lineLimit(1), privacySensitive()]}>
            {item.title}
          </Text>
          {item.count ? (
            <Text modifiers={[font({ size: 15 }), foregroundStyle(secondary)]}>{item.count}</Text>
          ) : (
            <Spacer />
          )}
          {item.server ? (
            <Text modifiers={[font({ size: 13 }), foregroundStyle(secondary), lineLimit(1), privacySensitive()]}>
              {item.server}
            </Text>
          ) : null}
        </HStack>
      </VStack>
    </Link>
  );
  if (family === "accessoryInline") {
    return <Text modifiers={[lineLimit(1), privacySensitive(), widgetURL(props.homeUrl)]}>{props.inline}</Text>;
  }
  if (family === "accessoryCircular") {
    const mark = props.focus === "empty" ? props.appName.slice(0, 1) : props.focusCount;
    return (
      <ZStack alignment="center" modifiers={[widgetURL(props.focusUrl), privacySensitive()]}>
        <AccessoryWidgetBackground />
        <VStack alignment="center" spacing={0}>
          <Text modifiers={[font({ size: 22, weight: "bold" }), lineLimit(1)]}>{mark}</Text>
          {props.focusLabel ? (
            <Text modifiers={[font({ size: 11, weight: "medium" }), lineLimit(1)]}>{props.focusLabel}</Text>
          ) : null}
        </VStack>
      </ZStack>
    );
  }
  if (lock) {
    return (
      <ZStack alignment="leading" modifiers={[widgetURL(props.homeUrl), privacySensitive()]}>
        <AccessoryWidgetBackground />
        <VStack alignment="leading" spacing={2} modifiers={[padding({ all: 2 })]}>
          {line(props.approvalLine, props.approvalUrl)}
          {line(props.runningLine, props.runningUrl)}
          {line(props.unreadLine, props.unreadUrl)}
          {props.focus === "empty" ? <Text modifiers={[lineLimit(2)]}>{props.emptyDetail}</Text> : null}
        </VStack>
      </ZStack>
    );
  }
  const lists = family === "systemLarge" || family === "systemExtraLarge";
  return (
    <VStack
      alignment="leading"
      modifiers={[
        padding({ all: compact ? 8 : 12 }),
        containerBackground(background, "widget"),
        widgetURL(props.homeUrl),
      ]}
    >
      <VStack
        alignment="leading"
        spacing={compact ? 4 : 8}
        modifiers={[frame({ maxWidth: 10000, alignment: "topLeading" })]}
      >
        {line(props.approvalLine, props.approvalUrl)}
        {lists ? section("approval").map(named) : null}
        {line(props.runningLine, props.runningUrl)}
        {lists ? section("running").map(named) : null}
        {line(props.unreadLine, props.unreadUrl)}
        {lists ? section("unread").map(named) : null}
        {props.focus === "empty" ? (
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ size: 16, weight: "semibold" })]}>{props.appName}</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle(secondary), lineLimit(3)]}>{props.emptyDetail}</Text>
          </VStack>
        ) : null}
      </VStack>
    </VStack>
  );
}

let widget: Widget<StatusWidgetProps> | null = null;
let lastSnapshot: string | null = null;

/** Registers the layout once. The extension reads the snapshot from the App Group after the first launch. */
export function statusWidgetBridge(empty: StatusWidgetProps): StatusWidgetBridge {
  try {
    widget ??= createWidget(STATUS_WIDGET_NAME, statusWidgetLayout, empty);
  } catch {
    return { update() {}, clear() {} };
  }
  const write = (props: StatusWidgetProps) => {
    try {
      const next = JSON.stringify(props);
      if (next === lastSnapshot) return;
      widget?.updateSnapshot(props);
      lastSnapshot = next;
    } catch {
      // A build without this widget target still opens.
    }
  };
  return { update: write, clear: write };
}
