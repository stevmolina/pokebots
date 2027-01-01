declare module "@pokebots/renderer-preview" {
  import type { JSX } from "@solidjs/web";

  export interface PokebotsPlaygroundProps {
    variant?: "default" | "landing";
    theme?: "dark" | "light";
  }

  export function PokebotsPlayground(props: PokebotsPlaygroundProps): JSX.Element;
}
