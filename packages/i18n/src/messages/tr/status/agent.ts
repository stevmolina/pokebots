import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/agent";

export const messages = {
  "status.agent.claudeWriteOutside":
    "Ajanın çalışma alanı, paylaşılan klasör ve geçici klasörler dışındaki {path} konumuna yaz.",
  "status.agent.contextCleared": "Bağlam temizlendi. Yeni bir sohbet burada başlıyor.",
  "status.agent.instructionsChanged": "Talimatlarını güncelledi",
  "status.agent.modelSwitchedForLimit": "Kullanım sınırına ulaşıldı. {model} modeline geçildi.",
  "status.agent.modelReturnedAfterLimit": "Kullanım sınırı bitti. {model} modeline geri dönüldü.",
  "status.agent.routineSkippedRunOpen": "Atlandı: son çalıştırma henüz bitmemişti",
  "status.agent.routineSkippedUsageLimit": "Atlandı: kullanım sınırına ulaşıldı",
  "status.agent.modelSwitchedForError": "Sağlayıcı hatası. {model} modeline geçildi.",
  "status.agent.modelSwitchedForSpentBalance":
    "{previous} için kredi kalmadı. {model} modeline geçildi. Yeniden kullanmak için kredi ekleyin ve sonra seçin.",
  "status.agent.modelReturnedAfterError": "Sağlayıcı hatasından sonra {model} modeline geri dönüldü.",
  "status.agent.marketplaceSuggested": "Bir Pazaryeri uygulaması önerildi: {app}.",
  "status.agent.settingShown": "Bir ayar gösterildi: {setting}.",
  "status.agent.channelMemberAdded": "{agent}, {member} ajanını kanala ekledi. İsteyen: {person}.",
  "status.agent.channelMemberRemoved": "{agent}, {member} ajanını kanaldan çıkardı. İsteyen: {person}.",
  "status.agent.channelInstructionsChanged": "{agent}, kanal talimatlarını değiştirdi. İsteyen: {person}.",
  "status.agent.channelRoutineCreated": "{agent}, {routine} rutinini oluşturdu. İsteyen: {person}.",
  "status.agent.channelRoutineUpdated": "{agent}, {routine} rutinini değiştirdi. İsteyen: {person}.",
  "status.agent.channelRoutineDeleted": "{agent}, {routine} rutinini sildi. İsteyen: {person}.",
  "status.agent.channelTaskCancelled": "{agent}, “{task}” görevini ve alt görevlerini iptal etti. İsteyen: {person}.",
  "status.agent.screenCaptureScreen": "Ana ekranı yakala ve görüntüyü ajanın modeline gönder.",
  "status.agent.screenCaptureChannel":
    "Görüntü {channel} kanalında görünür ve bu sunucuda kanalı okuyan her üye onu görebilir.",
  "status.agent.screenCaptureDisplay": "{name} ekranını yakala ve görüntüyü ajanın modeline gönder.",
  "status.agent.screenCaptureWindow": "{name} penceresini yakala ve görüntüyü ajanın modeline gönder.",
  "status.agent.screenCaptureRegion":
    "{x}, {y} konumundaki {width} × {height} noktalık ekran alanını yakala ve görüntüyü ajanın modeline gönder.",
  "status.agent.reportProblem":
    "Bu, uygulama sürümü ve sisteminizle birlikte herkese açık bir GitHub issue'su olur. Adınız görünmez.",
  "status.agent.reportPhoneProblem":
    "Bu; uygulama sürümü, sisteminiz ve telefonunuzun sürümü, sistemi ve destek günlüğüyle birlikte herkese açık bir GitHub issue'su olur. Adınız görünmez.",
  "status.agent.sendIdea": "Bu, herkese açık bir GitHub issue'su olur. Adın gösterilmez.",
  "status.agent.feedbackRecentErrors": "Sohbetteki son hatalar:",
  "status.agent.feedbackSameAs": "#{issue} numaralı issue'ya eklenir",
  "status.agent.feedbackSent": "Pokebots ekibine gönderildi: {title}",
  "status.agent.feedbackWithdrawn": "GitHub'dan kaldırıldı: {title}",
  "status.agent.feedbackWithdrawCommand": "#{issue} numaralı raporu GitHub'dan kaldır",
  "status.agent.feedbackWithdrawReason":
    "Bu raporu artık kimse GitHub'da göremez. Bu işlem geri alınamaz. Düzeltmek için ajan düzeltilmiş bir rapor gönderebilir.",
  "status.agent.feedbackWithdrawing": "Raporunuz GitHub'dan kaldırılıyor…",
  "status.agent.serverInstallCommand":
    "Pokebots'u başka bir bilgisayara {name} sunucusu olarak kuran ve hesabınızda oturum açan tek kullanımlık bir komut oluştur. Ajan onu orada çalıştırır.",
  "status.agent.serverInstallCard": "{name} sunucusu için kurulum komutu",
  "status.agent.browserProfileNamed":
    "{agents} ajanlarını {profile} tarayıcı profiline taşı. Onun oturum açma bilgilerini ve çerezlerini alırlar. Açık sekmeleri kapanır.",
  "status.agent.commitCoAuthorOff": "Tüm ajanların commit'lerine Pokebots'u ortak yazar olarak eklemeyi durdur.",
  "status.agent.commitCoAuthorOn": "Tüm ajanların commit'lerine Pokebots'u yeniden ortak yazar olarak ekle.",
  "status.agent.browserProfileNew":
    "Yeni {profile} tarayıcı profilini oluştur ve {agents} ajanlarını oraya taşı. Hiç oturum açma bilgisi yoktur. Açık sekmeleri kapanır.",
  "status.agent.browserProfileShared":
    "{agents} ajanlarını paylaşılan tarayıcı profiline taşı. Onun oturum açma bilgilerini ve çerezlerini alırlar. Açık sekmeleri kapanır.",
  "status.agent.browserProfileOwn":
    "{agents} ajanlarının her birine kendi tarayıcı profilini ver. Açık sekmeleri kapanır.",
  "status.agent.feedbackSending": "Geri bildiriminiz Pokebots ekibine gönderiliyor…",
  "status.agent.workflowDelete":
    "{title} iş akışını çalıştırmaları ve sürümleriyle birlikte silin. Açık adımları durur.",
  "status.agent.deleteAgents": "{agents} ajanlarını sohbetleri ve dosyalarıyla birlikte silin. Bu işlem geri alınamaz.",
  "status.agent.screenCaptureProgress": "Ekranı yakalamak için izin isteniyor…",
  "status.agent.screenCaptureReviewing": "Ekran görüntüsü inceleniyor…",
  "status.agent.browserOpening": "Web sayfası açılıyor…",
  "status.agent.browserReading": "Web sayfası okunuyor…",
  "status.agent.browserClicking": "Web sayfasında tıklanıyor…",
  "status.agent.browserTyping": "Web sayfasına yazılıyor…",
  "status.agent.browserActing": "Web sayfası kullanılıyor…",
  "status.agent.browserReviewing": "Web sayfası inceleniyor…",
  "status.agent.memoriesSearching": "Belleklerinde arıyor…",
  "status.agent.memoriesSearched": {
    one: "Belleklerinde aradı: {count} bulundu",
    other: "Belleklerinde aradı: {count} bulundu",
  },
  "status.agent.memoriesUpdating": "Belleklerini güncelliyor…",
  "status.agent.skillUsing": "{name} becerisini kullanıyor…",
  "status.agent.backdropSetting": "Arka plan değiştiriliyor…",
  "status.agent.skillReading": "Bir beceri okuyor…",
  "status.agent.toolStepFailed":
    "Bir araç adımı başarısız oldu; sonucu inceliyor ve sırada neyi deneyeceğine karar veriyor…",
  "status.agent.toolResultReviewing": "En son araç sonucu inceleniyor…",
  "status.agent.sourcesSearching": "Güncel bilgiler aranıyor…",
  "status.agent.sourcesReviewing": "Bulunan kaynaklar ve bilgiler inceleniyor…",
  "status.agent.informationGathering": "İlgili bilgiler toplanıyor…",
  "status.agent.informationReviewing": "Toplanan bilgiler inceleniyor…",
  "status.agent.workChecking": "İş kontrol ediliyor…",
  "status.agent.workReviewing": "Doğrulama sonuçları inceleniyor…",
  "status.agent.changesMaking": "İstenen değişiklikler yapılıyor…",
  "status.agent.changesReviewing": "Yapılan değişiklikler inceleniyor…",
  "status.agent.agentCoordinating": "Başka bir ajanla koordinasyon sağlanıyor…",
  "status.agent.agentResponseReviewing": "Diğer ajanın yanıtı inceleniyor…",
  "status.agent.commandRunningUnnamed": "Bir komut çalıştırılıyor…",
  "status.agent.toolStepWorking": "Bir sonraki araç destekli adım işleniyor…",
  "status.agent.webSearching": "Web’de “{query}” aranıyor…",
  "status.agent.urlFetching": "{host} açılıyor…",
  "status.agent.fileReading": "{name} okunuyor…",
  "status.agent.filesReading": "Dosyalar okunuyor…",
  "status.agent.filesListing": "{path} inceleniyor…",
  "status.agent.filesLooking": "Dosyalar inceleniyor…",
  "status.agent.textSearching": "“{query}” aranıyor…",
  "status.agent.filesSearchingText": "Dosyalarda aranıyor…",
  "status.agent.folderSizesMeasuring": "Klasör boyutları ölçülüyor…",
  "status.agent.diskSpaceChecking": "Boş disk alanı kontrol ediliyor…",
  "status.agent.processesChecking": "Çalışan işlemler kontrol ediliyor…",
  "status.agent.gitChecking": "Git deposu kontrol ediliyor…",
  "status.agent.commandRunning": "{program} çalıştırılıyor…",
  "status.agent.memoryChanges": "Bellek: {saved} kaydedildi, {updated} güncellendi, {forgotten} unutuldu.",
  "status.agent.memoryChangesWithConflicts":
    "Bellek: {saved} kaydedildi, {updated} güncellendi, {forgotten} unutuldu, {notChanged} değiştirilmedi çünkü önce başka bir mesaj dizisi değiştirdi.",
  "status.agent.mcpToolCall": "{name} MCP sunucusunun {tool} aracını çalıştır.",
  "status.agent.computerTimeUp": "Bugünkü bulut bilgisayar süresi doldu. {time} UTC saatinde yenilenir.",
  "status.agent.computerTimeRoutineName": "Bulut bilgisayar işine devam et ({context})",
  "status.agent.computerTimeRoutineInstruction":
    'Bulut bilgisayar süresi yenilendi. pokebots.computer_start aracını "{context}" bağlamıyla çağır ve bu sohbette duran işi bitir. İş tamamlandıysa veya artık gerekli değilse bunu tek satırda söyle.',
  "status.agent.deviceApproval": "Ajan ücretli bir cihaz istiyor. Bir kişinin Cihazlar bölümünden onaylaması gerekir.",
  "status.agent.deviceSession": "Ajan bir cihaz başlattı. Cihazlar bölümünden açın.",
  "status.agent.uiBlockClosedByMessage": "Yeni bir mesajla kapatıldı",
  "status.agent.nextStepContinues": "Ajan bir sonraki adımdan önce durdu. Devam ediyor ({current}/{limit}).",
  "status.agent.planContinues": "Planda açık adımlar var. Ajan devam ediyor ({current}/{limit}).",
  "status.agent.planStopped": "Ajan, planında açık adımlar varken durdu. Devam etmesi için bir mesaj gönderin.",
  "status.agent.compactionContinues": "Ajan bağlamını sıkıştırırken bağlantı kesildi. Ajan devam ediyor.",
  "status.agent.updateWorkNotResumed":
    "Güncelleme, kendiliğinden devam etmeyen bir arka plan işini durdurdu. Devam ettirmek için bir mesaj gönderin.",
  "status.agent.crashWorkNotResumed":
    "Pokebots beklenmedik şekilde durdu ve o sırada süren iş kendiliğinden devam etmedi. Devam etmesi için bir mesaj gönderin.",
  "status.agent.providerExitContinues": "Ajan yanıtını bitirmeden durdu. Ajan devam ediyor.",
  "status.agent.updateRestartContinues": "Pokebots bir güncelleme yüklemek için yeniden başladı. Ajan devam ediyor.",
  "status.agent.branchTitle": "Dallandırılmış sohbet",
  "status.agent.sharedRoomAction":
    "{room} odasında {person} adlı kişinin mesajından sonra {agent} bunu yapmak istiyor. Siz onaylamadan hiçbir şey çalışmaz.",
  "status.agent.sharedRoomActionFromBot":
    "{person} kişisinin ajanı {bot}, {room} odasında bir şey istedi ve {agent} bunu yapmak istiyor. Siz onaylamadan hiçbir şey çalışmaz.",
  "status.agent.sharedRoomActionFromMine":
    "Ajanınız {bot}, {room} odasında başka bir kişinin isteğini iletti ve {agent} bunu yapmak istiyor. Siz onaylamadan hiçbir şey çalışmaz.",
  "status.agent.sharedRoomResult":
    "{agent} tarafından üretilen bu sonucu yalnızca siz görüyorsunuz. {room} odasında paylaşmak istiyor musunuz?",
  "status.agent.subagentResumed": "Devam ettirilen alt aracı",
  "status.agent.subagentProcessEnded": "Bu alt aracı işini bitirmeden Claude işlemi sona erdi.",
} as const satisfies PartialTranslation<typeof source>;
