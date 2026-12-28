import { providerLogoShape } from "@pokebots/brand/provider-logo-shape";
import type { AgentProviderId } from "@pokebots/contracts/ipc";
import { useThemeColor } from "heroui-native/hooks";
import Svg, { Path } from "react-native-svg";
import { useCSSVariable } from "uniwind";

/** The colour of a provider mark. Codex, Grok and the others draw in the text colour. */
function useProviderColor(provider: AgentProviderId): string {
  const foreground = String(useThemeColor("foreground"));
  const [claude, gemini] = useCSSVariable(["--pokebots-provider-claude", "--pokebots-provider-antigravity"]);
  if (provider === "claude" && claude) return String(claude);
  if (provider === "antigravity" && gemini) return String(gemini);
  return foreground;
}

/** The mark of a provider, from the shapes that desktop draws too. */
/** `color` replaces the brand color, as on a selected chip whose fill hides a dark mark. */
export function ProviderMark({ provider, size, color }: { provider: AgentProviderId; size: number; color?: string }) {
  const brand = useProviderColor(provider);
  const fill = color ?? brand;
  const shape = providerLogoShape(provider);
  return (
    <Svg width={size} height={size} viewBox={shape.viewBox} accessibilityElementsHidden importantForAccessibility="no">
      {shape.paths.map((path) => (
        <Path
          key={path.d}
          d={path.d}
          fill={fill}
          opacity={path.opacity}
          fillRule={path.evenOdd ? "evenodd" : "nonzero"}
        />
      ))}
    </Svg>
  );
}
