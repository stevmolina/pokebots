import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Hızlı sohbet",
  "quickChat.agent.switch": "Ajanı değiştir. Şu an: {name}",
  "quickChat.agent.search": "Ajanlarda ara",
  "quickChat.agent.noMatch": "“{query}” adlı ajan yok",
  "quickChat.agent.none": "Bu sunucuda henüz ajan yok",
  "quickChat.agent.nonePlaceholder": "Ajanına mesaj yaz",
  "quickChat.openInApp": "Pokebots’ta aç",
  "quickChat.point.start": "Göster ve sohbet et",
  "quickChat.point.stop": "Göstermeyi durdur",
  "quickChat.picks.label": "Ekranından seçilenler",
  "quickChat.picks.remove": "{name} öğesini kaldır",
  "quickChat.picks.region": "Ekranın bir bölümü",
  "quickChat.picks.pending": "Görüntü alınıyor…",
  "quickChat.picks.sendsWith": "Mesajınla birlikte gider: {parts}",
  "quickChat.picks.picture": "bu bölümün görüntüsü",
  "quickChat.picks.appName": "uygulama adı",
  "quickChat.picks.windowTitle": "pencere başlığı",
  "quickChat.picks.page": "sayfa başlığı ve adresi",
  "quickChat.picks.selectedText": "seçili metin",
  "quickChat.pickError.failed": "Ekranından seçilemedi. Tekrar dene.",
  "quickChat.pickError.limit": {
    one: "Ekranından {count} bölüm seçebilirsin.",
    other: "Ekranından en fazla {count} bölüm seçebilirsin.",
  },
  "quickChat.sendFailed": "{name} için mesajın gönderilmedi.",
  "quickChat.permission.screen": "Pokebots’un seçtiğin yerin görüntüsünü alması için Ekran Kaydı izni gerekir.",
  "quickChat.permission.accessibility":
    "Tek bir düğme, resim veya metin seçmek için Erişilebilirlik’i aç. Bu izin olmadan pencerenin tamamını seçersin.",
  "quickChat.permission.restart": "Açtıktan sonra hâlâ çalışmıyorsa Pokebots’u yeniden başlat.",
  "quickChat.permission.open": "Sistem Ayarları’nı aç",
} as const satisfies PartialTranslation<typeof source>;
