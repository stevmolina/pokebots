import { StyleSheet, View } from "react-native";
import { usePreviewColors } from "@/features/design-preview/components/preview-parts";
import { useCalmRows } from "@/features/design-preview/model/calm-look";
import { previewSize } from "@/features/design-preview/model/preview-tokens";

/** The one thin line between the lanes and the folders of a chat list. */
export function ChatListDivider() {
  const calm = useCalmRows();
  const colors = usePreviewColors();
  if (!calm) {
    return <View className="bg-grouped-border mx-5 my-2" style={{ height: StyleSheet.hairlineWidth }} />;
  }
  return (
    <View style={{ paddingHorizontal: previewSize.sectionInset, paddingVertical: 8 }}>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.groupSeparator }} />
    </View>
  );
}
