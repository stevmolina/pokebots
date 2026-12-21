import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/window";

export const messages = {
  "window.localHostTitle": "Pokebots Yerel Ana Makine",
  "window.localClientTitle": "Pokebots Yerel İstemci",
  "window.additionalTitle": "Pokebots · Pencere {number}",
  "window.computerUsePermissionTitle": "Bilgisayar Kullanımını aç",
} as const satisfies PartialTranslation<typeof source>;
