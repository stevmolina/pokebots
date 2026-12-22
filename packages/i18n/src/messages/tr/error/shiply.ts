import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Başka bir uygulamadan gelen sohbet cihazları kullanamaz.",
  "error.shiply.agentNotLinked":
    "İsteyen kişinin bağlı bir Shiply hesabı yok. Cihazlar bölümünden bir hesap bağlayabilir.",
  "error.shiply.agentSeveralPeople":
    "Bu turda birkaç kişi istekte bulundu, bu yüzden ajan bir Shiply hesabı kullanamaz. İsteği tek bir kişi göndermeli.",
  "error.shiply.badAnswer": "Shiply bu uygulamanın okuyamadığı bir yanıt gönderdi.",
  "error.shiply.codeExpired": "Bağlantı kodunun süresi doldu. Bağlamayı yeniden başlatın.",
  "error.shiply.costChanged": "Cihazın ücreti değişti. Onaylamadan önce yeniden okuyun.",
  "error.shiply.failed": "Shiply işlemi başarısız oldu.",
  "error.shiply.linkDenied": "Bağlantı Shiply sayfasında reddedildi.",
  "error.shiply.linkExpired": "Shiply bağlantısı sona erdi. Hesabınızı yeniden bağlayın.",
  "error.shiply.linkFailed": "Shiply bağlantısı bu bilgisayara kaydedilemedi.",
  "error.shiply.linkRevoked": "Bu bağlantı Shiply'de kaldırıldı. Hesabınızı yeniden bağlayın.",
  "error.shiply.notLinked": "Bağlı bir Shiply hesabı yok.",
  "error.shiply.offerOff": "Bu bilgisayar cihazlarını sunmuyor. Bunu Cihazlar bölümünden açın.",
  "error.shiply.offerUnsupported": "Bu bilgisayarda sunulacak simülatör yok.",
  "error.shiply.offline": "Shiply'ye ulaşılamıyor. Daha sonra yeniden deneyin.",
  "error.shiply.ownerOnly": "Bu bilgisayarın cihazlarını yalnızca sahibi sunabilir.",
  "error.shiply.refused": "Shiply isteği reddetti ({code}).",
  "error.shiply.replayNotReady": "Kayıt hazır değil.",
  "error.shiply.requestEnded": "Bu onay isteği sona erdi. Cihazı yeniden başlatın.",
  "error.shiply.requestNotFound": "Bu onay isteği bulunamadı.",
  "error.shiply.unavailable": "Shiply bu sunucuda kullanılamıyor.",
} as const satisfies PartialTranslation<typeof source>;
