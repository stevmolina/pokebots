import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/connector";

export const messages = {
  // Sunucu ayarları > Bağlayıcılar: bu bilgisayarın yerleşik GitHub bağlantısı.
  "connector.github.title": "GitHub",
  "connector.github.description":
    "Bu bilgisayardaki her ajan GitHub depolarınızı, sorunlarınızı (issues), çekme isteklerinizi (pull requests), gh ve git araçlarını kullanabilir.",
  "connector.github.connect": "GitHub'a bağlan",
  "connector.github.pendingTitle": "Bu kodu GitHub'a yazın",
  "connector.github.pendingDescription": "GitHub tarayıcınızda açıldı. Bağlanmak için kodu oraya yazın.",
  "connector.github.waiting": "GitHub bekleniyor",
  "connector.github.copyCode": "Kodu kopyala",
  "connector.github.codeCopied": "Kopyalandı",
  "connector.github.openGitHub": "GitHub'ı aç",
  "connector.github.cancel": "İptal",
  "connector.github.connectedAs": "@{login} olarak bağlandı",
  "connector.github.repositoriesTitle": "Depolar",
  "connector.github.repositoriesDescription":
    "Ajanlar yalnızca Pokebots GitHub Uygulamasının yüklü olduğu depoları kullanabilir.",
  "connector.github.chooseRepositories": "Depoları seç",
  "connector.github.repositoriesLoading": "Depolar GitHub'dan okunuyor",
  "connector.github.repositoriesFailed": "Pokebots depoları GitHub'dan okuyamadı.",
  "connector.github.noRepositories": "Pokebots GitHub Uygulaması henüz bir depoya yüklenmedi.",
  // {count} bir sayıdır (örneğin 12).
  "connector.github.moreRepositories": {
    one: "Ve {count} depo daha",
    other: "Ve {count} depo daha",
  },
  // Yalnızca üyelerinin görebileceği bir deponun yanındaki rozet.
  "connector.github.private": "Özel",
  "connector.github.disconnect": "Bağlantıyı kes",
  "connector.github.disconnectTitle": "GitHub bağlantısını kes",
  "connector.github.disconnectSummary": "Tüm ajanlar GitHub erişimini kaybeder. Sohbetleriniz ve dosyalarınız kalır.",
  "connector.github.expiredTitle": "GitHub bağlantısının süresi doldu",
  "connector.github.expiredDescription": "Ajanlara yeniden GitHub erişimi vermek için @{login} olarak tekrar bağlanın.",
  "connector.github.reconnect": "Yeniden bağlan",
  "connector.github.actionFailed": "Pokebots GitHub bağlantısını değiştiremedi.",
  // GitHub sayfasının üst kısmındaki adın yanındaki durum.
  "connector.github.statusConnected": "Bağlandı",
  "connector.github.statusConnecting": "Bağlanıyor",
  "connector.github.statusExpired": "Süresi doldu",
  "connector.github.accountTitle": "Hesap",
  // {count} listedeki depo sayısıdır (örneğin 12).
  "connector.github.filterPlaceholder": {
    one: "{count} depoyu filtrele",
    other: "{count} depoyu filtrele",
  },
  "connector.github.filterLabel": "Depoları filtrele",
  // {query} kullanıcının filtreye yazdığı metindir.
  "connector.github.noMatch": "“{query}” ile eşleşen depo bulunamadı.",
  // Bağlanma iletişim kutusu. Adımlar sayı olarak gösterilir; ekran okuyucular adları okur.
  "connector.github.stepSignIn": "Oturum aç",
  "connector.github.stepConnected": "Bağlandı",
  "connector.github.requestingCode": "Pokebots GitHub'dan bir kod istiyor.",
  // {code} GitHub'a yazılacak koddur (örneğin WDJB-MJHT).
  "connector.github.codeLabel": "Kod {code}",
  "connector.github.failedTitle": "GitHub bağlanamadı",
  "connector.github.cancelConnecting": "GitHub bağlantısını iptal et",
  // {count} ajanların kullanabileceği depo sayısıdır.
  "connector.github.connectedSummary": {
    one: "{count} depo · bu bilgisayardaki her ajan",
    other: "{count} depo · bu bilgisayardaki her ajan",
  },
  "connector.github.done": "Bitti",
  "connector.github.later": "Daha sonra",
  // Bağlantıyı kesme öncesi onay. {login} GitHub hesap adıdır (örneğin octocat).
  "connector.github.disconnectConfirmTitle": "GitHub bağlantısı kesilsin mi?",
  "connector.github.disconnectConfirmDescription": "Bağlantıyı kesmek @{login} oturumunu bu bilgisayardan kaldırır.",
  "connector.github.disconnectEffectTools": "Tüm ajanlar GitHub araçlarını, gh ve git erişimini kaybeder.",
  "connector.github.disconnectEffectRevoke": "Ardından Pokebots yetkisini kaldırabileceğiniz GitHub açılır.",
  "connector.github.disconnectEffectKept": "Sohbetler, dosyalar ve ajan belleği bu bilgisayarda kalır.",
  // The same text for the connection of a joined server. {host} is the server name, such as Studio.
  "connector.github.descriptionHost":
    "{host} sunucusundaki her ajan GitHub depolarınızı, sorunlarınızı (issues), çekme isteklerinizi (pull requests), gh ve git araçlarını kullanabilir.",
  "connector.github.connectedSummaryHost": {
    one: "{count} depo · {host} sunucusundaki her ajan",
    other: "{count} depo · {host} sunucusundaki her ajan",
  },
  "connector.github.disconnectConfirmDescriptionHost":
    "Bağlantıyı kesmek @{login} oturumunu {host} sunucusundan kaldırır.",
  "connector.github.disconnectEffectKeptHost": "Sohbetler, dosyalar ve ajan belleği {host} sunucusunda kalır.",
  "connector.github.keepConnected": "Bağlı tut",
  "connector.github.close": "Kapat",
  // Bir entegrasyon sayfasının onu kaldıran eylemi içeren son bölümü.
  "connector.dangerZone": "Tehlikeli bölge",
  "connector.statusUnknown": "Bilinmiyor",
  "connector.readFailed": "Pokebots bu bağlantının durumunu okuyamadı.",

  // Sunucu ayarları > Bağlayıcılar: entegrasyonlar listesi. Her satır kendi sayfasını açar.

  // Sunucu ayarları > Bağlayıcılar > Slack: bir çalışma alanı tek OpenBot uygulamasını yükler ve Slack
  // Düzenleyicisi ajanı her isteği alır, ekibe sorar ve yanıtlar.
  "connector.slack.title": "Slack",
  "connector.slack.description":
    "Kullanıcılar Slack'te @OpenBot'tan bahseder veya doğrudan mesaj gönderir. Slack Düzenleyicisi doğru ajana sorar ve yanıtlar.",
  "connector.slack.statusConnected": "Bağlandı",
  "connector.slack.statusAttention": "Dikkat gerekiyor",
  // {workspace} Slack çalışma alanı adıdır.
  "connector.slack.summaryConnected": "{workspace} · Slack Düzenleyicisi yanıtlıyor",
  "connector.slack.summaryNoAgent": "{workspace} · Henüz yanıt veren bir ajan yok",
  "connector.slack.attentionTitle": {
    one: "{count} çalışma alanı için işlem gerekiyor",
    other: "{count} çalışma alanı için işlem gerekiyor",
  },
  "connector.slack.attentionDescription": "Aşağıdaki durum ne yapılması gerektiğini belirtir.",
  "connector.slack.connect": "Slack'e bağlan",
  "connector.slack.addAgent": "Ajan ekle",
  "connector.slack.actionFailed": "Slack değişikliği kabul etmedi",
  "connector.slack.workspaceTitle": "Çalışma alanları",
  "connector.slack.workspaceDescription": "Kullanıcılar @OpenBot'tan bahseder veya doğrudan mesaj gönderir.",
  "connector.slack.disconnectWorkspace": "Bağlantıyı kes",
  "connector.slack.disconnectAllTitle": "Slack bağlantısını kes",
  "connector.slack.disconnectAllSummary":
    "Tüm çalışma alanlarının bağlantısı kesilir. Kimse ajanlarınıza artık @OpenBot üzerinden ulaşamaz.",
  "connector.slack.disconnectAllSummaryOrchestrator":
    "Tüm çalışma alanlarının bağlantısı kesilir. Slack Düzenleyicisi ve sohbetleri Pokebots'tan silinir.",
  "connector.slack.missingScopes":
    "Pokebots Slack'te şu izinlere sahip değil: {scopes}. Çalışma alanı bağlantısını kesin, ardından tekrar bağlayın.",
  "connector.slack.retryAt": "Slack Pokebots'tan beklemesini istedi. {time} saatinde tekrar deneyecek.",
  "connector.slack.reconnect": "Yeniden bağlan",
  "connector.slack.pause": "Duraklat",
  "connector.slack.resume": "Sürdür",
  // {action} Pause gibi bir düğmedir; {name} çalışma alanı adıdır.
  "connector.slack.rowAction": "{action}: {name}",
  "connector.slack.orchestratorTitle": "Slack Düzenleyicisi",
  "connector.slack.orchestratorDescription":
    "Bu ajan Slack'ten gelen her isteği alır. Kısa olanları kendisi yanıtlar, diğer işleri doğru ajana iletir ve yanıtı ileti dizisinde paylaşır.",
  "connector.slack.orchestratorNone": "Henüz yanıt veren bir ajan yok",
  "connector.slack.orchestratorNoneDescription": "Slack Düzenleyicisini ekleyin, aksi takdirde Slack yanıt alamaz.",
  "connector.slack.inviteNote":
    "Pokebots her genel kanala ve her yeni kanala kendiliğinden katılır. Özel bir kanal için onu davet edin: /invite @OpenBot.",
  // Bağlanma iletişim kutusu. Adımlar sayı olarak gösterilir; ekran okuyucular adları okur.
  "connector.slack.stepWorkspace": "Çalışma alanı",
  "connector.slack.stepAgent": "Ajan",
  "connector.slack.connectTitle": "Bir Slack çalışma alanına bağlanın",
  "connector.slack.connectDescription":
    "Pokebots çalışma alanına “OpenBot” adında bir uygulama yükler ve her genel kanala katılır.",
  "connector.slack.connectStepBrowser": "Slack tarayıcınızda açılır",
  "connector.slack.connectStepAllow": "Sağ üst köşeden çalışma alanını seçin, ardından İzin Ver'e tıklayın",
  "connector.slack.connectStepReturn": "Slack işlemi tamamlandığında bu iletişim kutusu devam eder",
  "connector.slack.connectInSlack": "Slack'te bağlan",
  "connector.slack.connectWaiting": "Slack bekleniyor. Kurulumu tarayıcınızda tamamlayın.",
  "connector.slack.agentStepTitle": "Slack Düzenleyicisini ekleyin",
  // {workspace} Slack çalışma alanı adıdır.
  "connector.slack.agentStepDescription": "Bu yeni ajan, {workspace} içinde @OpenBot'a gönderilen her şeyi yanıtlar.",
  "connector.slack.orchestratorName": "Slack Düzenleyicisi",
  "connector.slack.orchestratorRole": "Slack'te yanıt verir ve ekibe sorar",
  "connector.slack.orchestratorDoesReceive": "Her Slack isteğini ilk olarak alır",
  "connector.slack.orchestratorDoesDelegate": "Her görevi en uygun ajana iletir",
  "connector.slack.orchestratorDoesAnswer": "Yanıtı Slack ileti dizisinde paylaşır",
  "connector.slack.orchestratorModel": "Model",
  "connector.slack.doneTitle": "Pokebots {workspace} içinde",
  "connector.slack.doneDescription": "Herhangi bir genel kanalda @OpenBot'tan bahsedin veya doğrudan mesaj gönderin.",
  "connector.slack.done": "Bitti",
  "connector.slack.disconnectTitle": "{workspace} bağlantısı kesilsin mi?",
  "connector.slack.disconnectDescription":
    "Pokebots {workspace} içinde yanıt vermeyi durdurur ve Slack belirtecini bu bilgisayardan kaldırır.",
  "connector.slack.disconnectDescriptionHost":
    "Pokebots {workspace} içinde yanıt vermeyi durdurur ve Slack belirtecini {host} sunucusundan kaldırır.",
  "connector.slack.disconnectEffect": "{workspace} içindeki kişiler artık @OpenBot aracılığıyla ajanlarınıza ulaşamaz.",
  "connector.slack.removeEffectKept": "Konuşmalar ve Slack Düzenleyicisi Pokebots'ta kalır.",
  "connector.slack.removeEffectDeleted": "Slack Düzenleyicisi ve konuşmaları Pokebots'tan silinir.",
  "connector.slack.keep": "Bağlı tut",
  "connector.slack.close": "Kapat",
  "connector.slack.addWorkspace": "Çalışma alanı ekle",
  "connector.slack.limitReached": {
    one: "En fazla {count} çalışma alanı bağlayabilirsiniz.",
    other: "En fazla {count} çalışma alanı bağlayabilirsiniz.",
  },
  "connector.slack.summaryMany": {
    one: "{count} çalışma alanı · Slack Düzenleyicisi yanıtlıyor",
    other: "{count} çalışma alanı · Slack Düzenleyicisi yanıtlıyor",
  },

  // Sunucu ayarları > Bağlayıcılar > Discord: bir Discord sunucusu tek OpenBot botunu ekler ve Discord
  // Düzenleyicisi ajanı her isteği alır, ekibe sorar ve yanıtlar. Her zaman "Discord sunucusu" yazın.
  "connector.discord.title": "Discord",
  "connector.discord.description":
    "Kullanıcılar bir Discord sunucusunun kanalında @OpenBot'tan bahseder. Discord Düzenleyicisi doğru ajana sorar ve yanıtlar.",
  "connector.discord.statusConnected": "Bağlandı",
  "connector.discord.statusAttention": "Dikkat gerekiyor",
  // {workspace} Discord sunucusunun adıdır.
  "connector.discord.summaryConnected": "{workspace} · Discord Düzenleyicisi yanıtlıyor",
  "connector.discord.summaryNoAgent": "{workspace} · Henüz yanıt veren bir ajan yok",
  "connector.discord.attentionTitle": {
    one: "{count} Discord sunucusu için işlem gerekiyor",
    other: "{count} Discord sunucusu için işlem gerekiyor",
  },
  "connector.discord.attentionDescription": "Aşağıdaki durum ne yapılması gerektiğini belirtir.",
  "connector.discord.connect": "Discord'a bağlan",
  "connector.discord.addAgent": "Ajan ekle",
  "connector.discord.actionFailed": "Discord değişikliği kabul etmedi",
  "connector.discord.workspaceTitle": "Discord sunucuları",
  "connector.discord.workspaceDescription":
    "Bir kanalda @OpenBot'tan bahsedin. Devam etmek için “OpenBot”'a yanıt verin.",
  "connector.discord.disconnectWorkspace": "Bağlantıyı kes",
  "connector.discord.disconnectAllTitle": "Discord bağlantısını kes",
  "connector.discord.disconnectAllSummary":
    "Tüm sunucuların bağlantısı kesilir. Kimse ajanlarınıza artık @OpenBot üzerinden ulaşamaz.",
  "connector.discord.disconnectAllSummaryOrchestrator":
    "Tüm sunucuların bağlantısı kesilir. Discord Düzenleyicisi ve sohbetleri Pokebots'tan silinir.",
  "connector.discord.missingScopes":
    "Pokebots Discord'da şu izinlere sahip değil: {scopes}. Discord sunucusu bağlantısını kesin, ardından tekrar bağlayın.",
  "connector.discord.retryAt": "Discord Pokebots'tan beklemesini istedi. {time} saatinde tekrar deneyecek.",
  "connector.discord.reconnect": "Yeniden bağlan",
  "connector.discord.pause": "Duraklat",
  "connector.discord.resume": "Sürdür",
  // {action} Pause gibi bir düğmedir; {name} Discord sunucusunun adıdır.
  "connector.discord.rowAction": "{action}: {name}",
  "connector.discord.orchestratorTitle": "Discord Düzenleyicisi",
  "connector.discord.orchestratorDescription":
    "Bu ajan Discord'dan gelen her isteği alır. Kısa olanları kendisi yanıtlar, diğer işleri doğru ajana iletir ve yanıtı kanalda verir.",
  "connector.discord.orchestratorNone": "Henüz yanıt veren bir ajan yok",
  "connector.discord.orchestratorNoneDescription":
    "Discord Düzenleyicisini ekleyin, aksi takdirde Discord yanıt alamaz.",
  "connector.discord.channelsNote": "Pokebots, rolünün görebildiği kanalları görür.",
  // Bağlanma iletişim kutusu. Adımlar sayı olarak gösterilir; ekran okuyucular adları okur.
  "connector.discord.stepWorkspace": "Discord sunucusu",
  "connector.discord.stepAgent": "Ajan",
  "connector.discord.connectTitle": "Bir Discord sunucusuna bağlanın",
  "connector.discord.connectDescription": "Pokebots, Discord sunucusuna “OpenBot” adında bir bot ekler.",
  "connector.discord.connectStepBrowser": "Discord tarayıcınızda açılır",
  "connector.discord.connectStepAllow": "Sunucuyu seçin, ardından Yetkilendir'e tıklayın",
  "connector.discord.connectStepReturn": "Discord işlemi tamamlandığında bu iletişim kutusu devam eder",
  "connector.discord.connectInDiscord": "Discord'da bağlan",
  "connector.discord.connectWaiting": "Discord bekleniyor. Yetkilendirmeyi tarayıcınızda tamamlayın.",
  "connector.discord.agentStepTitle": "Discord Düzenleyicisini ekleyin",
  // {workspace} Discord sunucusunun adıdır.
  "connector.discord.agentStepDescription": "Bu yeni ajan, {workspace} içinde @OpenBot'a gönderilen her şeyi yanıtlar.",
  "connector.discord.orchestratorName": "Discord Düzenleyicisi",
  "connector.discord.orchestratorRole": "Discord'da yanıt verir ve ekibe sorar",
  "connector.discord.orchestratorDoesReceive": "Her Discord isteğini ilk olarak alır",
  "connector.discord.orchestratorDoesDelegate": "Her görevi en uygun ajana iletir",
  "connector.discord.orchestratorDoesAnswer": "Yanıtı Discord kanalında verir",
  "connector.discord.orchestratorModel": "Model",
  "connector.discord.doneTitle": "Pokebots {workspace} içinde",
  "connector.discord.doneDescription": "Bir kanalda @OpenBot'tan bahsedin. Devam etmek için “OpenBot”'a yanıt verin.",
  "connector.discord.done": "Bitti",
  "connector.discord.disconnectTitle": "{workspace} bağlantısı kesilsin mi?",
  "connector.discord.disconnectDescription":
    "Pokebots {workspace} içinde yanıt vermeyi bırakır ve Discord bağlantısını bu bilgisayardan kaldırır.",
  "connector.discord.disconnectDescriptionHost":
    "Pokebots {workspace} içinde yanıt vermeyi bırakır ve Discord bağlantısını {host} sunucusundan kaldırır.",
  "connector.discord.disconnectEffect":
    "{workspace} içindeki kişiler artık @OpenBot aracılığıyla ajanlarınıza ulaşamaz.",
  "connector.discord.removeEffectKept": "Konuşmalar ve Discord Düzenleyicisi Pokebots'ta kalır.",
  "connector.discord.removeEffectDeleted": "Discord Düzenleyicisi ve konuşmaları Pokebots'tan silinir.",
  "connector.discord.keep": "Bağlı tut",
  "connector.discord.close": "Kapat",
  "connector.discord.addWorkspace": "Discord sunucusu ekle",
  "connector.discord.limitReached": {
    one: "En fazla {count} Discord sunucusu bağlayabilirsiniz.",
    other: "En fazla {count} Discord sunucusu bağlayabilirsiniz.",
  },
  "connector.discord.summaryMany": {
    one: "{count} Discord sunucusu · Discord Düzenleyicisi yanıtlıyor",
    other: "{count} Discord sunucusu · Discord Düzenleyicisi yanıtlıyor",
  },
  "connector.discord.accessTitle": "Pokebots'u kimler kullanabilir",
  "connector.discord.accessDescription":
    "Pokebots yalnızca bu kişilere yanıt verir. Diğerlerinin bahsetmelerini yok sayar.",
  "connector.discord.accessEveryone": "Sunucudaki herkes",
  "connector.discord.accessEveryoneDescription": "Pokebots'un gördüğü bir kanala yazabilen herkes ondan bahsedebilir.",
  "connector.discord.accessRoles": "{roles} rolüne sahip üyeler",
  "connector.discord.accessChoose": "Rolleri seç",
  "connector.discord.accessDialogTitle": "{workspace} içinde Pokebots'u kimler kullanabilir?",
  "connector.discord.accessDialogDescription": "Hiçbir rol seçilmezse herkes Pokebots'tan bahsedebilir.",
  "connector.discord.accessLoading": "Roller yükleniyor…",
  "connector.discord.accessLoadFailed": "Discord rolleri yüklenmedi",
  "connector.discord.accessNoRoles": "Bu sunucuda seçilecek rol yok.",
  "connector.discord.accessRoleDeleted": "{role} (silindi)",
  "connector.discord.accessSave": "Kaydet",
  "connector.discord.accessHostUpdate": "Rol seçmek için {host} üzerindeki Pokebots'u güncelleyin.",
  // Sunucu ayarları > Bağlayıcılar > Telegram: her sohbet tek OpenBot botunu ekler ve Telegram
  // Düzenleyicisi ajanı tüm sohbetlerin mesajlarını alır, ekibe sorar ve yanıtlar.
  "connector.telegram.title": "Telegram",
  "connector.telegram.description":
    "Pokebots botunu bir Telegram grubuna ekleyin veya botla doğrudan bir sohbet açın. Telegram Düzenleyicisi doğru ajana sorar ve yanıtlar.",
  "connector.telegram.statusConnected": "Bağlandı",
  "connector.telegram.statusAttention": "Dikkat gerekiyor",
  // {count} bağlı Telegram sohbetlerinin sayısıdır.
  "connector.telegram.summaryConnected": {
    one: "{count} sohbet · Telegram Düzenleyicisi yanıtlıyor",
    other: "{count} sohbet · Telegram Düzenleyicisi yanıtlıyor",
  },
  "connector.telegram.summaryNoAgent": {
    one: "{count} sohbet · Henüz yanıt veren bir ajan yok",
    other: "{count} sohbet · Henüz yanıt veren bir ajan yok",
  },
  "connector.telegram.attentionTitle": {
    one: "{count} sohbet için işlem gerekiyor",
    other: "{count} sohbet için işlem gerekiyor",
  },
  "connector.telegram.attentionDescription": "Aşağıdaki durum ne yapılması gerektiğini belirtir.",
  "connector.telegram.connect": "Telegram'a bağlan",
  "connector.telegram.addAgent": "Ajan ekle",
  "connector.telegram.actionFailed": "Telegram değişikliği kabul etmedi",
  "connector.telegram.chatsTitle": "Sohbetler",
  "connector.telegram.groupDescription": "Kullanıcılar bottan bahseder veya mesajlarını yanıtlar.",
  "connector.telegram.directDescription": "Bu sohbetteki her mesaj Telegram Düzenleyicisine gider.",
  "connector.telegram.helpRemoved":
    "Pokebots botu artık bu sohbette değil. Sohbetin bağlantısını kesin, sonra botu yeniden ekleyin.",
  "connector.telegram.helpRelayUnavailable":
    "Pokebots bu bilgisayarda Telegram mesajlarını alamıyor. Oturum açın, Sunucu ayarlarında bu bilgisayara bir ad verin ve Pokebots'u açık tutun.",
  "connector.telegram.helpRelayUnavailableHost":
    "{host} üzerindeki Pokebots Telegram mesajlarını alamıyor. {host} üzerinde oturum açın, Sunucu ayarlarında sunucuya bir ad verin ve Pokebots'u açık tutun.",
  "connector.telegram.helpError": "Pokebots bu sohbete ulaşamıyor. Yeniden bağlanın veya sohbetin bağlantısını kesin.",
  "connector.telegram.helpNotLinked": "Bu sohbet bu sunucuya bağlı değil. Bağlamak için Yeniden bağlan'ı seçin.",
  "connector.telegram.retryAt": "Telegram Pokebots'tan beklemesini istedi. {time} saatinde tekrar deneyecek.",
  "connector.telegram.pause": "Duraklat",
  "connector.telegram.resume": "Sürdür",
  "connector.telegram.reconnect": "Yeniden bağlan",
  "connector.telegram.disconnectChat": "Bağlantıyı kes",
  "connector.telegram.disconnectAllTitle": "Telegram bağlantısını kes",
  "connector.telegram.disconnectAllSummary":
    "Tüm sohbetlerin bağlantısı kesilir. Kimse ajanlarınıza artık Pokebots botu üzerinden ulaşamaz.",
  "connector.telegram.disconnectAllSummaryOrchestrator":
    "Tüm sohbetlerin bağlantısı kesilir. Telegram Düzenleyicisi ve sohbetleri Pokebots'tan silinir.",
  // {action} Pause gibi bir düğmedir; {name} sohbet adıdır.
  "connector.telegram.rowAction": "{action}: {name}",
  "connector.telegram.linkChat": "Sohbet bağla",
  "connector.telegram.addToGroup": "Bir gruba ekle",
  "connector.telegram.openDirectChat": "Doğrudan sohbet aç",
  "connector.telegram.orchestratorTitle": "Telegram Düzenleyicisi",
  "connector.telegram.orchestratorDescription":
    "Bu ajan tüm Telegram sohbetlerinizden Pokebots'a gelen mesajları alır. Kısa olanları kendisi yanıtlar, diğer işleri doğru ajana iletir ve yanıtı sohbette paylaşır.",
  "connector.telegram.orchestratorNone": "Henüz yanıt veren bir ajan yok",
  "connector.telegram.orchestratorNoneDescription":
    "Telegram Düzenleyicisini ekleyin, aksi takdirde Telegram yanıt alamaz.",
  "connector.telegram.mentionNote":
    "Bir grupta bottan bahsedin veya mesajlarını yanıtlayın. Doğrudan sohbette her mesaj bota gider.",
  // Bağlanma iletişim kutusu. Adımlar sayı olarak gösterilir; ekran okuyucular adları okur.
  "connector.telegram.stepChat": "Sohbet",
  "connector.telegram.stepAgent": "Ajan",
  "connector.telegram.connectTitle": "Bir Telegram sohbeti bağlayın",
  "connector.telegram.connectDescription":
    "Pokebots botunu bir gruba ekleyin veya botla doğrudan bir sohbet açın. Tek bir bot tüm sohbetlerinize hizmet eder.",
  "connector.telegram.connectStepBrowser": "Telegram tarayıcınızda açılır",
  "connector.telegram.connectStepPick": "Grubu seçin veya doğrudan sohbette Başlat'a dokunun",
  "connector.telegram.connectStepReturn": "Sohbet bağlandığında bu iletişim kutusu devam eder",
  "connector.telegram.connectWaiting": "Telegram bekleniyor. Telegram'da sohbeti seçin.",
  "connector.telegram.agentStepTitle": "Telegram Düzenleyicisini ekleyin",
  // {chat} Telegram sohbetinin adıdır.
  "connector.telegram.agentStepDescription":
    "Bu yeni ajan, {chat} içinde ve daha sonra bağladığınız her sohbette Pokebots'a gelen mesajları yanıtlar.",
  "connector.telegram.orchestratorName": "Telegram Düzenleyicisi",
  "connector.telegram.orchestratorRole": "Telegram'da yanıt verir ve ekibe sorar",
  "connector.telegram.orchestratorDoesReceive": "Pokebots'a gelen her Telegram mesajını ilk olarak alır",
  "connector.telegram.orchestratorDoesDelegate": "Her görevi en uygun ajana iletir",
  "connector.telegram.orchestratorDoesAnswer": "Yanıtı Telegram sohbetinde paylaşır",
  "connector.telegram.orchestratorModel": "Model",
  "connector.telegram.doneTitle": "Pokebots {chat} içinde",
  "connector.telegram.done": "Bitti",
  "connector.telegram.disconnectTitle": "{chat} bağlantısı kesilsin mi?",
  "connector.telegram.leaveDescription":
    "Pokebots botu {chat} sohbetinden ayrılır ve Pokebots orada yanıt vermeyi bırakır.",
  "connector.telegram.disconnectEffect":
    "{chat} içindeki kişiler artık Pokebots botu aracılığıyla ajanlarınıza ulaşamaz.",
  "connector.telegram.removeEffectKept": "Konuşmalar ve Telegram Düzenleyicisi Pokebots'ta kalır.",
  "connector.telegram.removeEffectDeleted":
    "Bu son sohbet olduğundan Telegram Düzenleyicisi ve konuşmaları Pokebots'tan silinir.",
  "connector.telegram.keep": "Bağlı tut",
  "connector.telegram.close": "Kapat",
  // Market > Uygulamalar > WhatsApp: bir WhatsApp numarası bu bilgisayarı cihaz olarak bağlar ve WhatsApp
  // Düzenleyicisi ajanı tüm numaraların mesajlarını alır, ekibe sorar ve yanıtlar.
  "connector.whatsapp.title": "WhatsApp",
  "connector.whatsapp.description":
    "Bir WhatsApp numarasını bu bilgisayara bağlayın. WhatsApp Düzenleyicisi doğru ajana sorar ve yanıtlar.",
  "connector.whatsapp.descriptionHost":
    "Bir WhatsApp numarasını bu sunucuya bağlayın. WhatsApp Düzenleyicisi doğru ajana sorar ve yanıtlar.",
  "connector.whatsapp.statusConnected": "Bağlandı",
  "connector.whatsapp.statusAttention": "Dikkat gerekiyor",
  // {count} bağlı WhatsApp numaralarının sayısıdır.
  "connector.whatsapp.summaryConnected": {
    one: "{count} numara · WhatsApp Düzenleyicisi yanıtlıyor",
    other: "{count} numara · WhatsApp Düzenleyicisi yanıtlıyor",
  },
  "connector.whatsapp.summaryNoAgent": {
    one: "{count} numara · Henüz yanıt veren bir ajan yok",
    other: "{count} numara · Henüz yanıt veren bir ajan yok",
  },
  "connector.whatsapp.attentionTitle": {
    one: "{count} numara için işlem gerekiyor",
    other: "{count} numara için işlem gerekiyor",
  },
  "connector.whatsapp.attentionDescription": "Aşağıdaki durum ne yapılması gerektiğini belirtir.",
  "connector.whatsapp.connect": "WhatsApp'ı bağla",
  "connector.whatsapp.addAgent": "Ajan ekle",
  "connector.whatsapp.actionFailed": "WhatsApp değişikliği kabul etmedi",
  "connector.whatsapp.numbersTitle": "Numaralar",
  "connector.whatsapp.linkNumber": "Numara bağla",
  "connector.whatsapp.ownNumberNote": "“Kendine mesaj gönder” sohbetiniz ve izin verdiğiniz kişiler Pokebots'a ulaşır.",
  "connector.whatsapp.dedicatedNote":
    "İzin verdiğiniz kişiler Pokebots'a ulaşır. Diğer kişiler size iletmeleri için bir kod alır.",
  "connector.whatsapp.helpLoggedOut": "WhatsApp bu bilgisayarı bağlı cihazlardan kaldırdı. Numarayı yeniden bağlayın.",
  "connector.whatsapp.helpLoggedOutHost": "WhatsApp bu sunucuyu bağlı cihazlardan kaldırdı. Numarayı yeniden bağlayın.",
  "connector.whatsapp.helpError":
    "Pokebots bu numarada WhatsApp'a ulaşamıyor. Yeniden bağlanın veya numaranın bağlantısını kesin.",
  "connector.whatsapp.helpKeysUnreadable":
    "Pokebots bu numaranın kayıtlı anahtarlarını okuyamıyor. Numarayı yeniden bağlayın.",
  "connector.whatsapp.retryAt": "WhatsApp Pokebots'tan beklemesini istedi. {time} saatinde tekrar deneyecek.",
  "connector.whatsapp.pause": "Duraklat",
  "connector.whatsapp.resume": "Sürdür",
  "connector.whatsapp.reconnect": "Yeniden bağlan",
  "connector.whatsapp.linkAgain": "Yeniden bağla",
  "connector.whatsapp.disconnect": "Bağlantıyı kes",
  "connector.whatsapp.disconnectAllTitle": "WhatsApp bağlantısını kes",
  "connector.whatsapp.disconnectAllSummary":
    "Tüm numaraların bağlantısı kesilir. Kimse ajanlarınıza artık WhatsApp üzerinden ulaşamaz.",
  "connector.whatsapp.disconnectAllSummaryOrchestrator":
    "Tüm numaraların bağlantısı kesilir. WhatsApp Düzenleyicisi ve sohbetleri Pokebots'tan silinir.",
  // {action} Pause gibi bir düğmedir; {name} WhatsApp numarası veya bir kişinin adıdır.
  "connector.whatsapp.rowAction": "{action}: {name}",
  "connector.whatsapp.ownNumber": "Kişisel numara",
  "connector.whatsapp.ownNumberDescription":
    "Yalnızca “Kendine mesaj gönder” sohbetiniz ve izin verdiğiniz kişiler yazabilir. Diğer kişiler yanıt almaz. Kapalıyken Pokebots tanımadığınız kişilere bir kodla yanıt verir.",
  "connector.whatsapp.workingMessage": "“Üzerinde çalışılıyor…” mesajı",
  "connector.whatsapp.workingMessageDescription":
    "Pokebots bunu ajan çalışırken gönderir, sonra yanıtla değiştirir. Önceki bir isteği bekleyen istek de bir bekleme mesajı alır. Yalnızca yanıtı göndermek için kapatın.",
  "connector.whatsapp.statusReactions": "Durum tepkileri",
  "connector.whatsapp.statusReactionsDescription":
    "Pokebots bir mesaj geldiğinde 👀, yanıt hazır olduğunda ✅ tepkisi verir. Hiç tepki göndermemek için kapatın.",
  "connector.whatsapp.orchestratorTitle": "WhatsApp Düzenleyicisi",
  "connector.whatsapp.orchestratorDescription":
    "Bu ajan bağlı tüm numaralarınızdan Pokebots'a gelen mesajları alır. Kısa olanları kendisi yanıtlar, diğer işleri doğru ajana iletir ve WhatsApp'ta yanıt verir.",
  "connector.whatsapp.orchestratorNone": "Henüz yanıt veren bir ajan yok",
  "connector.whatsapp.orchestratorNoneDescription":
    "WhatsApp Düzenleyicisini ekleyin, aksi takdirde WhatsApp yanıt alamaz.",
  "connector.whatsapp.note":
    "Kişisel numaranızda “Kendine mesaj gönder” sohbetinize yazın. İzin verdiğiniz kişiler numaraya yazar.",
  // Bağlama iletişim kutusu. Adımlar sayı olarak gösterilir; ekran okuyucular adları okur.
  "connector.whatsapp.stepNumber": "Numara",
  "connector.whatsapp.stepAgent": "Ajan",
  "connector.whatsapp.connectTitle": "WhatsApp'ı bağlayın",
  "connector.whatsapp.connectDescription":
    "Numarayı seçin, ardından telefonunuzdaki WhatsApp'tan bu bilgisayarı bağlayın.",
  "connector.whatsapp.connectDescriptionHost":
    "Numarayı seçin, ardından telefonunuzdaki WhatsApp'tan bu sunucuyu bağlayın.",
  "connector.whatsapp.kindLabel": "Numara",
  "connector.whatsapp.kindPersonal": "Kişisel numaram",
  "connector.whatsapp.kindPersonalDescription":
    "Pokebots yalnızca “Kendine mesaj gönder” sohbetinizi ve izin verdiğiniz kişileri yanıtlar. Diğer kişiler yanıt almaz.",
  "connector.whatsapp.kindDedicated": "Yalnızca Pokebots için bir numara",
  "connector.whatsapp.kindDedicatedDescription":
    "Pokebots bu numaradan tanımadığınız her kişiye, size iletmesi için bir kodla yanıt verir. Onları burada onaylarsınız.",
  "connector.whatsapp.methodLabel": "Bağlama yöntemi",
  "connector.whatsapp.methodQr": "QR kodu",
  "connector.whatsapp.methodCode": "Eşleme kodu",
  "connector.whatsapp.phoneLabel": "Telefon numarası",
  "connector.whatsapp.phoneDescription": "+44 7700 900123 gibi ülke koduyla birlikte.",
  "connector.whatsapp.phoneInvalid": "Telefon numarasını ülke koduyla birlikte yazın.",
  "connector.whatsapp.showQr": "QR kodunu göster",
  "connector.whatsapp.getCode": "Kod al",
  "connector.whatsapp.starting": "WhatsApp'tan kod isteniyor…",
  "connector.whatsapp.connectStepOpen": "Telefonunuzda WhatsApp'ı açın",
  "connector.whatsapp.connectStepDevices": "Ayarlar'a, ardından Bağlı cihazlar'a, ardından Cihaz bağla'ya dokunun",
  "connector.whatsapp.connectStepScan": "Telefonu bu koda doğrultun",
  "connector.whatsapp.connectWaiting": "Telefon bekleniyor. Kod yaklaşık her 20 saniyede bir değişir.",
  "connector.whatsapp.qrLabel": "WhatsApp bağlantı kodu",
  "connector.whatsapp.codeStepDevices": "WhatsApp'ta Bağlı cihazlar'ı açın ve Cihaz bağla'ya dokunun",
  "connector.whatsapp.codeStepPhone": "“Bunun yerine telefon numarasıyla bağla” öğesine dokunun",
  "connector.whatsapp.codeStepType": "Bu kodu telefona yazın",
  // {code} eşleme kodudur, karakter karakter okunur.
  "connector.whatsapp.codeLabel": "Eşleme kodu {code}",
  "connector.whatsapp.copyCode": "Kodu kopyala",
  "connector.whatsapp.codeWaiting": "Telefon bekleniyor.",
  "connector.whatsapp.failedTitle": "WhatsApp bağlanmadı",
  "connector.whatsapp.failedTimeout": "Telefon kullanmadan önce kodun süresi doldu.",
  "connector.whatsapp.failedRefused": "WhatsApp bağlantıyı reddetti. Birkaç dakika bekleyin, sonra tekrar deneyin.",
  "connector.whatsapp.failedBusy": "Başka bir bağlama işlemi sürüyor. Bitmesini bekleyin, sonra tekrar deneyin.",
  "connector.whatsapp.failedUnavailable": "Pokebots WhatsApp'a ulaşamıyor. İnternet bağlantısını kontrol edin.",
  "connector.whatsapp.tryAgain": "Tekrar dene",
  "connector.whatsapp.agentStepTitle": "WhatsApp Düzenleyicisini ekleyin",
  // {number} WhatsApp numarası veya adıdır.
  "connector.whatsapp.agentStepDescription":
    "Bu yeni ajan, {number} üzerinde ve daha sonra bağladığınız her numarada Pokebots'a gelen mesajları yanıtlar.",
  "connector.whatsapp.orchestratorName": "WhatsApp Düzenleyicisi",
  "connector.whatsapp.orchestratorRole": "WhatsApp'ta yanıt verir ve ekibe sorar",
  "connector.whatsapp.orchestratorDoesReceive": "Pokebots'a gelen her WhatsApp mesajını ilk olarak alır",
  "connector.whatsapp.orchestratorDoesDelegate": "Her görevi en uygun ajana iletir",
  "connector.whatsapp.orchestratorDoesAnswer": "Yanıtı WhatsApp sohbetinde paylaşır",
  "connector.whatsapp.orchestratorModel": "Model",
  "connector.whatsapp.doneTitle": "Pokebots {number} ile bağlandı",
  "connector.whatsapp.done": "Bitti",
  "connector.whatsapp.disconnectTitle": "{number} bağlantısı kesilsin mi?",
  "connector.whatsapp.disconnectDescription":
    "Pokebots {number} üzerinde WhatsApp oturumunu kapatır. Pokebots kapalıysa cihazı WhatsApp > Bağlı cihazlar bölümünden de kaldırın.",
  "connector.whatsapp.disconnectEffect": "Kişiler artık {number} üzerinden ajanlarınıza ulaşamaz.",
  "connector.whatsapp.removeEffectKept": "Konuşmalar ve WhatsApp Düzenleyicisi Pokebots'ta kalır.",
  "connector.whatsapp.removeEffectDeleted":
    "Bu son numara olduğundan WhatsApp Düzenleyicisi ve konuşmaları Pokebots'tan silinir.",
  "connector.whatsapp.keep": "Bağlı tut",
  "connector.whatsapp.close": "Kapat",
  // Bir numara üzerinden iş verebilecek kişiler: telefon numarasıyla kişiler ve gruplar.
  "connector.whatsapp.sendersTitle": "{number} için kimler yazabilir",
  "connector.whatsapp.sendersDescription": "Bu kişiler ve gruplar ajanlarınıza iş verebilir.",
  "connector.whatsapp.sendersEmpty": "Yalnızca siz yazabilirsiniz. Bir kişi veya grup ekleyin.",
  "connector.whatsapp.sendersLimit": "Bir numara en fazla {count} kişiye ve gruba izin verebilir.",
  "connector.whatsapp.senderGroup": "Grup",
  "connector.whatsapp.removeSender": "Kaldır",
  "connector.whatsapp.addContact": "Kişi ekle",
  "connector.whatsapp.addGroup": "Grup ekle",
  "connector.whatsapp.contactTitle": "Bir kişi ekleyin",
  "connector.whatsapp.contactDescription": "Bu kişi WhatsApp'tan ajanlarınıza iş verebilir.",
  "connector.whatsapp.contactName": "Ad",
  "connector.whatsapp.contactNameDescription": "İsteğe bağlı. Boş bırakılırsa listede telefon numarası gösterilir.",
  "connector.whatsapp.add": "Ekle",
  "connector.whatsapp.groupTitle": "Bir grup ekleyin",
  "connector.whatsapp.groupDescription":
    "Bu gruptaki kişiler numarayı etiketlediğinde veya mesajlarını yanıtladığında ajanlarınıza iş verebilir.",
  "connector.whatsapp.groupSearch": "Grup ara",
  "connector.whatsapp.groupsLoading": "Gruplar okunuyor…",
  "connector.whatsapp.groupsLoadFailed": "Pokebots grupları okuyamadı",
  "connector.whatsapp.groupsEmpty": "Bu numara hiçbir grupta değil.",
  "connector.whatsapp.groupsNoMatch": "Bu adda bir grup yok.",
  "connector.whatsapp.groupAdded": "Eklendi",
  // Yalnızca OpenBot için olan bir numaraya yazan ve sahibine vermek için kod alan kişiler.
  "connector.whatsapp.requestsTitle": "{number} için istekler",
  "connector.whatsapp.requestsDescription":
    "Bu kişiler numaraya yazdı ve bir kod aldı. Bir kişiyi yalnızca size aynı kodu verdiyse onaylayın.",
  "connector.whatsapp.requestsEmpty": "İstek yok.",
  // {code} 6 karakterli koddur; {number} kişinin kısmen gizlenmiş telefon numarasıdır.
  "connector.whatsapp.requestDetail": "Kod {code} · {number}",
  "connector.whatsapp.approve": "Onayla",
  "connector.whatsapp.deny": "Reddet",
  "connector.onePassword.title": "1Password",
  "connector.onePassword.description":
    "Ajanların Pokebots tarayıcısında sitelere oturum açabilmesi için özel bir 1Password kasasını bir hizmet hesabı aracılığıyla Pokebots ile paylaşın.",
  "connector.onePassword.howItWorks":
    "Bağlanma, 1Password hesabınızda “Shared with Pokebots” adlı bir kasa ve yalnızca bu kasayı okuyabilen bir hizmet hesabı oluşturur. Pokebots kayıtlı girişleri bu bilgisayardaki kendi tarayıcısında doldurur; bu nedenle yalnızca o kasaya taşıdığınız öğeler paylaşılır. Ajanlar hiçbir zaman parola görmez.",
  "connector.onePassword.connect": "1Password'e bağlan",
  "connector.onePassword.setupTitle": "Kurulum",
  "connector.onePassword.stepCliTitle": "1Password CLI'yi yükleyin",
  "connector.onePassword.stepCliChecking": "Bu bilgisayarda 1Password CLI aranıyor",
  "connector.onePassword.stepCliInstalling": "1Password CLI, 1Password'den indiriliyor",
  "connector.onePassword.stepCliReady": "{version} sürümü yüklü.",
  "connector.onePassword.stepCliMissing":
    "Pokebots bunu 1Password'den kendi klasörüne indirir. Yönetici parolası gerekmez.",
  "connector.onePassword.stepCliManual":
    "Pokebots bunu bu bilgisayara yükleyemiyor. 1Password'den yükleyin, ardından bu sayfaya dönün.",
  "connector.onePassword.installCli": "Yükle",
  "connector.onePassword.stepAppTitle": "CLI entegrasyonunu açın",
  "connector.onePassword.stepAppDescription":
    "1Password uygulamasında Settings > Developer bölümünü açın ve “Integrate with 1Password CLI” seçeneğini açın.",
  "connector.onePassword.stepAppReady": "1Password uygulaması, CLI'nin paylaşılan kasayı oluşturmasına izin veriyor.",
  "connector.onePassword.openApp": "1Password'ü aç",
  "connector.onePassword.openAppFailed": "Pokebots, 1Password'ü açamadı.",
  "connector.onePassword.checkAgain": "Tekrar denetle",
  "connector.onePassword.stepVaultTitle": "Paylaşılan kasayı oluşturun",
  "connector.onePassword.stepVaultDescription":
    "Pokebots, “Shared with Pokebots” kasasını ve yalnızca onu okuyabilen bir hizmet hesabı oluşturur. 1Password sizden onay ister.",
  "connector.onePassword.useTokenDescription":
    "Bu adımlar yerine 1Password.com'dan bir hizmet hesabı belirteci yapıştırın.",
  "connector.onePassword.useTokenAction": "Belirteç kullan",
  "connector.onePassword.tokenLabel": "Hizmet hesabı belirteci",
  "connector.onePassword.tokenPlaceholder": "ops_…",
  "connector.onePassword.connectWithToken": "Bağlan",
  "connector.onePassword.approveInApp": "İsteği 1Password uygulamasında onaylayın",
  "connector.onePassword.cancel": "İptal",
  "connector.onePassword.chooseAccountTitle": "Bir hesap seçin",
  "connector.onePassword.chooseAccountDescription": "Pokebots paylaşılan kasayı seçtiğiniz hesapta oluşturur.",
  "connector.onePassword.useAccount": "Bu hesabı kullan",
  "connector.onePassword.vaultTitle": "Paylaşılan kasa",
  "connector.onePassword.vaultDescription":
    "Ajanların bir girişle oturum açmasına izin vermek için girişi 1Password'de bu kasaya taşıyın. Durdurmak için kaldırın.",
  "connector.onePassword.loginsLoading": "Girişler 1Password'den okunuyor",
  "connector.onePassword.loginCount": {
    one: "{count} giriş",
    other: "{count} giriş",
  },
  "connector.onePassword.disconnect": "Bağlantıyı kes",
  "connector.onePassword.disconnectTitle": "1Password bağlantısını kes",
  "connector.onePassword.disconnectSummary":
    "Pokebots belirteci unutur. Kasa ve hizmet hesabı 1Password'de kalır; artık gerekmiyorsa onları orada kaldırın.",
  "connector.onePassword.actionFailed": "Pokebots 1Password bağlantısını değiştiremedi.",
  "connector.onePassword.statusConnected": "Bağlandı",
  "connector.onePassword.statusConnecting": "Bağlanıyor",
  "connector.onePassword.descriptionHost":
    "Ayrı bir 1Password kasasını bir hizmet hesabıyla {host} üzerindeki Pokebots ile paylaşın; böylece {host} üzerindeki ajanlar onun tarayıcısında sitelere oturum açabilir.",
  "connector.onePassword.howItWorksHost":
    "{host} bir hizmet hesabı belirteciyle bağlanır. 1Password.com'da yalnızca Pokebots ile paylaştığınız kasayı okuyabilen bir hizmet hesabı oluşturun ve belirtecini buraya yapıştırın. {host} belirteci denetler ve saklar; bu bilgisayar saklamaz. Ajanlar hiçbir zaman parola görmez.",
  "connector.onePassword.disconnectSummaryHost":
    "{host} belirteci unutur. Kasa ve hizmet hesabı 1Password'de kalır; artık gerekmiyorsa onları orada kaldırın.",
  "connector.onePassword.machinesTitle": "Makineleriniz",
  "connector.onePassword.machinesShareNote":
    "Pokebots kasayı başka kimin okuyabileceğini seçmez. Ekip arkadaşlarınıza erişim vermek için kasayı 1Password'de paylaşın.",
  "connector.onePassword.machinesAutomatic": "Yeni makineleri otomatik kur",
  "connector.onePassword.machinesAutomaticDescription":
    "Pokebots, sahibi olduğunuz veya yönettiğiniz her yeni sunucuyu bir kez kurar. Kaldırdığınız bir sunucuyu yeniden kurmaz.",
  "connector.onePassword.machinesEmpty": "Henüz katıldığınız bir sunucu yok.",
  "connector.onePassword.machinesOthers": {
    one: "{count} diğer sunucu kurulamıyor",
    other: "{count} diğer sunucu kurulamıyor",
  },
  "connector.onePassword.machinesSummary": {
    one: "{count} makinenin {done} tanesi kuruldu",
    other: "{count} makinenin {done} tanesi kuruldu",
  },
  "connector.onePassword.machinesSetUpAll": "Tümünü kur",
  "connector.onePassword.machinesShow": "Makineleri göster",
  "connector.onePassword.machinesHide": "Makineleri gizle",
  "connector.onePassword.machineConnected": { one: "Bağlı · {count} giriş", other: "Bağlı · {count} giriş" },
  "connector.onePassword.machineConnectedNoCount": "Bağlı",
  "connector.onePassword.machineNotSetUp": "Kurulmadı",
  "connector.onePassword.machineSettingUp": "Kuruluyor",
  "connector.onePassword.machineFailed": "Başarısız: {reason}",
  "connector.onePassword.machineRemoved":
    "Kaldırıldı. Sunucu belirtecini unuttu. “{name}” hesabını da durdurmak için 1Password.com'da Developer > Service accounts bölümünden iptal edin.",
  "connector.onePassword.machineMember": "Bu sunucuyu yalnızca bir sahip veya yönetici kurabilir",
  "connector.onePassword.machineOffline": "Çevrimdışı",
  "connector.onePassword.machineNeedsUpdate": "1Password'ü kullanmak için sunucuyu güncelleyin",
  "connector.onePassword.machineChecking": "Denetleniyor",
  "connector.onePassword.machineConnect": "Bağla",
  "connector.onePassword.machineRemove": "Kaldır",
  "connector.bitwarden.title": "Bitwarden",
  "connector.bitwarden.description": "Tarayıcı girişlerini Bitwarden'dan doldurun.",
  "connector.bitwarden.setup":
    "Bitwarden CLI'yi yükleyin ve bw login ile oturum açın. Shared with Pokebots adlı bir klasör oluşturun ve içine yalnızca ajanların kullanabileceği girişleri koyun. bw unlock --raw komutunu çalıştırın ve oturum anahtarını aşağıya yapıştırın. Ana parolanızı yapıştırmayın.",
  "connector.bitwarden.scope":
    "Bu bilgisayardaki tüm ajanlar Shared with Pokebots içindeki eşleşen girişleri kullanabilir. Pokebots tam HTTPS kaynaklarını kullanır. Ana parola istemi veya özel URI eşleştirme kuralı gerektiren öğeleri kullanmaz.",
  "connector.bitwarden.session":
    "Oturum anahtarı bellekte kalır. Kasa 8 saat kullanılmazsa veya Pokebots kapanırsa tekrar bağlanın. Bağlantıyı kesmek Pokebots erişimini durdurur; diğer Bitwarden istemcilerini kilitlemez.",
  "connector.bitwarden.sessionKey": "Bitwarden oturum anahtarı",
  "connector.bitwarden.connect": "Bitwarden'a bağlan",
  "connector.bitwarden.disconnect": "Bitwarden bağlantısını kes",
  "connector.bitwarden.disconnectAction": "Bağlantıyı kes",
  "connector.bitwarden.disconnectSummary":
    "Pokebots oturum anahtarını unutur. Ajanlar artık Bitwarden'dan giriş bilgisi dolduramaz. Diğer Bitwarden istemcilerinin kilidi açık kalır.",
  "connector.bitwarden.disconnectSummaryHost":
    "{host} API anahtarını ve ana parolayı kaldırır. {host} üzerindeki ajanlar artık Bitwarden'dan giriş bilgisi dolduramaz.",
  "connector.bitwarden.connected": "Bağlandı",
  "connector.bitwarden.actionFailed": "Pokebots Bitwarden bağlantısını değiştiremedi.",
  "connector.bitwarden.descriptionHost":
    "{host} üzerindeki tarayıcı girişlerini Bitwarden veya Vaultwarden'dan doldurun.",
  "connector.bitwarden.setupHost":
    "{host} kendi Bitwarden CLI'si ile oturum açar. Kasanızda Shared with Pokebots adlı bir klasör oluşturun ve içine yalnızca ajanların kullanabileceği girişleri koyun. Web kasasında Ayarlar › Güvenlik › Anahtarlar'ı açın ve API anahtarınızı görüntüleyin. Aşağıya sunucu adresini, client_id, client_secret ve ana parolanızı girin.",
  "connector.bitwarden.scopeHost":
    "{host} üzerindeki tüm ajanlar Shared with Pokebots içindeki eşleşen girişleri kullanabilir. Pokebots tam HTTPS kaynaklarını kullanır. Ana parola isteyen öğeleri veya özel URI eşleşme kuralı olan öğeleri kullanmaz.",
  "connector.bitwarden.sessionHost":
    "{host}, yeniden başlatmadan sonra kilidi tekrar açabilmek için API anahtarını ve ana parolayı şifreli olarak saklar. Bu bilgisayar bunları saklamaz. Bağlantıyı kesmek bunları {host} üzerinden kaldırır. {host} sunucu adresine HTTPS ile ulaşabilmelidir.",
  "connector.bitwarden.serverUrl": "Sunucu adresi",
  "connector.bitwarden.folderTitle": "Paylaşılan klasör",
  "connector.bitwarden.folderDescription":
    "Ajanların bir girişle oturum açmasına izin vermek için girişi Bitwarden'da bu klasöre taşıyın. Durdurmak için kaldırın.",
  "connector.bitwarden.folderName": "Shared with Pokebots",
  "connector.bitwarden.folderKind": "Bitwarden'daki klasör",
  "connector.bitwarden.clientId": "API anahtarı client_id",
  "connector.bitwarden.clientSecret": "API anahtarı client_secret",
  "connector.bitwarden.masterPassword": "Ana parola",
  "connector.bitwarden.connecting": "Bağlanıyor",
  "connector.protonPass.title": "Proton Pass",
  "connector.protonPass.description":
    "Ajanlar, paylaşılan bir Proton Pass kasasındaki oturum bilgileriyle sitelerde oturum açar.",
  "connector.protonPass.descriptionHost":
    "{host} üzerindeki ajanlar, paylaşılan bir Proton Pass kasasındaki oturum bilgileriyle sitelerde oturum açar.",
  "connector.protonPass.connect": "Bağla",
  "connector.protonPass.moreWays": "Diğer bağlanma yolları",
  "connector.protonPass.useKey": "Erişim anahtarı kullan",
  "connector.protonPass.keyLabel": "Erişim anahtarı",
  "connector.protonPass.keyPlaceholder": "pst_…",
  "connector.protonPass.setupTitle": "Kurulum",
  "connector.protonPass.setupDescription":
    "Bağla, Proton oturum açma sayfasını tarayıcınızda açar. Sonra Pokebots paylaşılan kasayı oluşturur ve yalnızca salt okunur bir anahtar saklar.",
  "connector.protonPass.setupDescriptionHost":
    "Bağla, Proton oturum açma sayfasını tarayıcınızda açar. Sonra {host} paylaşılan kasayı oluşturur ve yalnızca salt okunur bir anahtar saklar.",
  "connector.protonPass.vaultName": "Shared with Pokebots",
  "connector.protonPass.vaultSetup":
    "Pokebots bu kasayı bağlandığınızda oluşturur. Paylaşmak için oturum bilgilerini buraya taşıyın.",
  "connector.protonPass.showSteps": "Adımları göster",
  "connector.protonPass.stepsLabel": "Bağlantı adımları",
  "connector.protonPass.stepSignIn": "Oturum aç",
  "connector.protonPass.stepVault": "Paylaşılan kasayı oluştur",
  "connector.protonPass.stepDone": "Bitti",
  "connector.protonPass.signInTitle": "Proton’da oturum açın",
  "connector.protonPass.signInStarting": "Pokebots oturum açmayı başlatıyor. Proton sayfası tarayıcınızda açılır.",
  "connector.protonPass.signInDescription":
    "Oturum açma tarayıcınızda açık. Proton parolanızı ve ikinci faktörünüzü ister.",
  "connector.protonPass.signInDescriptionHost":
    "{host} için oturum açma tarayıcınızda açık. Proton parolanızı ve ikinci faktörünüzü ister.",
  "connector.protonPass.extraPasswordDescription": "Proton Pass ek parolanızı istiyor.",
  "connector.protonPass.extraPasswordWrong": "Ek parola doğru değil. Yeniden girin.",
  "connector.protonPass.extraPasswordLabel": "Ek parola",
  "connector.protonPass.continue": "Devam",
  "connector.protonPass.setupStepTitle": "Paylaşılan kasa oluşturuluyor",
  "connector.protonPass.setupStepDescription":
    "Pokebots “{vault}” kasasını ve onun için salt okunur bir anahtar oluşturur. Sonra Proton oturumunuzu kapatır.",
  "connector.protonPass.doneTitle": "Proton Pass bağlandı",
  "connector.protonPass.doneDescription":
    "Ajanların oturum açabilmesi için oturum bilgilerini “{vault}” kasasına taşıyın.",
  "connector.protonPass.failedTitle": "Proton Pass bağlanmadı",
  "connector.protonPass.copyLink": "Bağlantıyı kopyala",
  "connector.protonPass.linkCopied": "Kopyalandı",
  "connector.protonPass.openAgain": "Yeniden aç",
  "connector.protonPass.done": "Bitti",
  "connector.protonPass.close": "Kapat",
  "connector.protonPass.statusConnecting": "Bağlanıyor",
  "connector.protonPass.statusConnected": "Bağlı",
  "connector.protonPass.statusExpired": "Anahtarın süresi doldu",
  "connector.protonPass.expiredTitle": "Proton Pass anahtarının süresi doldu",
  "connector.protonPass.expiredDescription":
    "Siz yeniden oturum açana kadar ajanlar paylaşılan oturum bilgilerinizle oturum açamaz.",
  "connector.protonPass.reconnect": "Yeniden bağla",
  "connector.protonPass.planTitle": "Proton Pass, Pass Plus içeren bir plan gerektirir",
  "connector.protonPass.planDescription":
    "Proton Pass CLI, Pass Plus içeren bir Proton planı gerektirir. Mail Plus gibi diğer ücretli planlar bunu içermez. Planınızı değiştirin, sonra yeniden bağlanın.",
  "connector.protonPass.vaultTitle": "Paylaşılan kasa",
  "connector.protonPass.vaultDescription":
    "Ajanlar bu kasadaki oturum bilgileriyle oturum açabilir. Paylaşmak için bir oturum bilgisini buraya taşıyın.",
  "connector.protonPass.loginCount": { one: "{count} giriş", other: "{count} giriş" },
  "connector.protonPass.loginsLoading": "Oturum bilgileri sayılıyor…",
  "connector.protonPass.keyExpires": "Salt okunur. {date} tarihinde sona erer.",
  "connector.protonPass.keyExpired": "Salt okunur. {date} tarihinde sona erdi.",
  "connector.protonPass.keyNoExpiry": "Salt okunur. Süresi dolmaz.",
  "connector.protonPass.disconnectTitle": "Proton Pass bağlantısını kes",
  "connector.protonPass.disconnectSummary":
    "Pokebots bu bilgisayardaki erişim anahtarını siler. Kasa ve içindeki oturum bilgileri Proton hesabınızda kalır.",
  "connector.protonPass.disconnectSummaryHost":
    "Pokebots {host} üzerindeki erişim anahtarını siler. Kasa ve içindeki oturum bilgileri Proton hesabınızda kalır.",
  "connector.protonPass.disconnect": "Bağlantıyı kes",
  "connector.protonPass.actionFailed": "Pokebots, Proton Pass bağlantısını değiştiremedi.",
  "connector.keeper.title": "Keeper",
  "connector.keeper.description":
    "Ajanlar, paylaşılan bir Keeper klasöründeki oturum bilgileriyle sitelerde oturum açar.",
  "connector.keeper.descriptionHost":
    "{host} üzerindeki ajanlar, paylaşılan bir Keeper klasöründeki oturum bilgileriyle sitelerde oturum açar.",
  "connector.keeper.connect": "Bağla",
  "connector.keeper.setupTitle": "Oturum aç",
  "connector.keeper.setupDescription":
    "Keeper e-posta adresinizi ve ana parolanızı girin. Pokebots bunları Keeper Commander'a bir kez verir ve saklamaz. Keeper Commander, Keeper'ın komut satırı aracıdır.",
  "connector.keeper.setupDescriptionHost":
    "Keeper e-posta adresinizi ve ana parolanızı girin. {host} bunları Keeper Commander'a bir kez verir ve saklamaz. Keeper Commander, Keeper'ın komut satırı aracıdır.",
  "connector.keeper.emailLabel": "E-posta",
  "connector.keeper.passwordLabel": "Ana parola",
  // The exact folder name that Pokebots makes in Keeper. Keep it in English.
  "connector.keeper.folderName": "Shared with Pokebots",
  "connector.keeper.folderSetup":
    "Pokebots bu klasörü bağlandığınızda kasanızda oluşturur. Paylaşmak için oturum bilgilerini buraya taşıyın.",
  "connector.keeper.showSteps": "Adımları göster",
  "connector.keeper.stepsLabel": "Bağlantı adımları",
  "connector.keeper.stepSignIn": "Oturum aç",
  "connector.keeper.stepVerify": "Doğrula",
  "connector.keeper.stepDone": "Bitti",
  "connector.keeper.signInTitle": "Keeper'da oturum açılıyor",
  "connector.keeper.signInDescription": "Keeper Commander hesabınızla oturum açıyor.",
  "connector.keeper.signInDescriptionHost": "{host}, Keeper'da hesabınızla oturum açıyor.",
  "connector.keeper.twoFactorTitle": "Kodunuzu girin",
  "connector.keeper.twoFactorDescription":
    "Keeper iki adımlı doğrulama kodu istiyor. Kimlik doğrulama uygulamanızdaki veya kısa mesajınızdaki kodu girin.",
  "connector.keeper.deviceTitle": "Bu cihazı onaylayın",
  "connector.keeper.deviceDescription":
    "Keeper, diğer cihazlarınıza bir onay e-postası ve bildirim gönderdi. E-postadaki bağlantıdan veya başka bir cihazdan bu cihazı onaylayın, sonra Devam'a basın. Ya da e-postadaki kodu yazın.",
  "connector.keeper.codeLabel": "Kod",
  "connector.keeper.codeWrong": "Kod doğru değil. Yeniden girin.",
  "connector.keeper.continue": "Devam",
  "connector.keeper.setupStepTitle": "Paylaşılan klasör oluşturuluyor",
  "connector.keeper.setupStepDescription":
    "Pokebots kasanızda “{folder}” klasörünü oluşturur ve bu cihaz için oturum açmayı etkinleştirir.",
  "connector.keeper.doneTitle": "Keeper bağlandı",
  "connector.keeper.doneDescription":
    "Ajanların oturum açabilmesi için oturum bilgilerini “{folder}” klasörüne taşıyın.",
  "connector.keeper.failedTitle": "Keeper bağlanmadı",
  "connector.keeper.done": "Bitti",
  "connector.keeper.close": "Kapat",
  "connector.keeper.statusConnecting": "Bağlanıyor",
  "connector.keeper.statusConnected": "Bağlı",
  "connector.keeper.statusExpired": "Oturum sona erdi",
  "connector.keeper.expiredTitle": "Keeper oturumu sona erdi",
  "connector.keeper.expiredDescription":
    "Siz yeniden bağlanana kadar ajanlar paylaşılan oturum bilgilerinizle oturum açamaz. Aşağıya ana parolanızı girin.",
  "connector.keeper.planTitle": "Keeper Commander engellendi",
  "connector.keeper.planDescription":
    "Keeper yöneticiniz bu hesap için Keeper Commander'a izin vermiyor. İzin vermesini isteyin, sonra yeniden bağlanın.",
  "connector.keeper.folderTitle": "Paylaşılan klasör",
  "connector.keeper.folderDescription":
    "Ajanların bir oturum bilgisiyle oturum açmasına izin vermek için onu Keeper'da bu klasöre taşıyın. Durdurmak için kaldırın.",
  "connector.keeper.loginCount": { one: "{count} giriş", other: "{count} giriş" },
  "connector.keeper.loginsLoading": "Oturum bilgileri sayılıyor…",
  "connector.keeper.disconnectTitle": "Keeper bağlantısını kes",
  "connector.keeper.disconnectSummary":
    "Pokebots bu bilgisayardaki Keeper oturumunu sonlandırır. Klasör ve içindeki oturum bilgileri Keeper kasanızda kalır.",
  "connector.keeper.disconnectSummaryHost":
    "Pokebots {host} üzerindeki Keeper oturumunu sonlandırır. Klasör ve içindeki oturum bilgileri Keeper kasanızda kalır.",
  "connector.keeper.disconnect": "Bağlantıyı kes",
  "connector.keeper.actionFailed": "Pokebots, Keeper bağlantısını değiştiremedi.",
} as const satisfies PartialTranslation<typeof source>;
