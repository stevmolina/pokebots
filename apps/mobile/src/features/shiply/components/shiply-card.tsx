import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import Smartphone from "lucide-react-native/icons/smartphone";
import type { PropsWithChildren } from "react";
import { View } from "react-native";

/** The chat card of a Shiply device, in the shape of the cloud computer card. */
export function ShiplyCard({ title, subtitle, children }: PropsWithChildren<{ title: string; subtitle?: string }>) {
  const [iconColor] = useThemeColor(["muted"]);
  return (
    <View
      className="w-[92%] max-w-[440px] self-start gap-2 rounded-[20px] bg-control/60 px-4 py-3"
      style={{ borderCurve: "circular" }}
    >
      <View className="flex-row items-center gap-3">
        <View className="h-9 w-9 items-center justify-center rounded-xl bg-control">
          <Smartphone color={String(iconColor)} size={18} />
        </View>
        <View className="shrink grow gap-0.5">
          <Typography.Paragraph className="font-medium" numberOfLines={1}>
            {title}
          </Typography.Paragraph>
          {subtitle ? (
            <Typography.Paragraph type="body-xs" className="text-text-secondary">
              {subtitle}
            </Typography.Paragraph>
          ) : null}
        </View>
      </View>
      {children}
    </View>
  );
}

export function ShiplyNote({ children, alert = false }: PropsWithChildren<{ alert?: boolean }>) {
  return (
    <Typography.Paragraph
      type="body-xs"
      accessibilityRole={alert ? "alert" : undefined}
      className={alert ? "text-danger-text" : "text-text-secondary"}
    >
      {children}
    </Typography.Paragraph>
  );
}
