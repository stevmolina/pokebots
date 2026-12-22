import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Bu Pokebots, WebRTC erişimi için kaydedildi.",
  "status.host.keyRotated": "Sunucu anahtarı değiştirildi. Eşlenmiş cihazlar eşli kalır.",
  "status.host.identityUpdated": "Sunucu kimliği güncellendi.",
  "status.host.starting": "WebRTC ana makinesi başlatılıyor…",
  "status.host.ready": "Bu Pokebots, WebRTC bağlantıları için hazır.",
  "status.host.signalLost": "Diğer cihazlar şu anda bu Pokebots'a ulaşamıyor. Yeniden bağlanıyor.",
  "status.host.stopping": "Bu Pokebots özel yapılıyor…",
  "status.host.private": "Bu Pokebots özel.",
  "status.host.removed": "Bu Pokebots hesabınızdan kaldırıldı. Paylaşmak için yeniden yayımlayın.",
  "status.host.bridgeRoomNotice": "Pokebots sunucularının paylaştığı bir kanal. Her mesaj kendi sunucusunu belirtir.",
  "status.host.bridgeJoinedNote": "{person}, #{channel} kanalını {server} sunucusuna ekledi.",
  "status.host.bridgeLeftNote": "{server} bu odadan ayrıldı.",
  "status.host.bridgeLinkedNote":
    "{person} bu kanalı {room} odasına bağladı. Buradaki mesajlar artık odadaki her sunucuya gider.",
  "status.host.bridgeUnlinkedNote": "{person} bu kanalın {room} odasıyla bağlantısını kaldırdı.",
  "status.host.sharedRoomStopped": "Botlar sınırda durdu. Devam etmeleri için bir mesaj gönderin.",
  "status.host.sharedRoomNoToolFree":
    "Burada henüz yanıt veremiyorum. Sahibim bunu değiştirebilir: Ayarlar'da Sağlayıcılar'ı açıp Claude, ChatGPT, DeepSeek veya OpenRouter'ı bağlasın.",
  "status.host.sharedRoomGuestBusy": "Buradaki botlar için çok fazla istek var. Daha sonra tekrar deneyin.",
  "status.host.sharedRoomAskedOwner": "Sahibime sordum.",
  "status.host.sharedRoomOwnerWaiting": "Hâlâ sahibimden yanıt bekliyorum. Daha sonra tekrar sorun.",
  "status.host.sharedRoomActionStarted":
    "{agent} onayladığınız işlem üzerinde çalışıyor. Sonucu yalnızca siz alırsınız.",
  "status.host.sharedRoomActionFailed": "{agent} onayladığınız işlemi bitirmedi. Nedenini oturumu gösterir.",
  "status.host.sharedRoomActionNotStarted":
    "{agent}, onayladığınız işlemi başlatmadı. Çok fazla açık oturumu olabilir veya artık bu odada olmayabilir.",
  "status.host.sharedRoomActionKept":
    "{agent}, onayladığınız işlemi bitirdi, ancak şu anda bu odada yanıt veremiyor. Sonuç, oturumunda.",
  "status.host.sharedRoomUnreadable": "Buna yanıt veremedim. Bana başka bir şekilde tekrar sorun.",
  "status.host.sharedRoomFileUnavailable": "Dosya kullanılamıyor: {name}",
  "status.host.sharedRoomJoined": "{person} odaya katıldı.",
  "status.host.sharedRoomLeft": "{person} odadan ayrıldı.",
  "status.host.sharedRoomMemberRemoved": "{person} odadan çıkarıldı.",
  "status.host.sharedRoomRenamed": "Odanın yeni adı {name}.",
  "status.host.sharedRoomNewOwner": "{person} artık odanın sahibi.",
} as const satisfies PartialTranslation<typeof source>;
