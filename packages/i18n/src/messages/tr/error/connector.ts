import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  // Yerleşik GitHub bağlantısı: cihaz akışı, belirteç yenileme ve saklanan dosya.
  "error.connector.githubUnavailable": "Pokebots'un bu derlemesinde GitHub Uygulaması yok.",
  "error.connector.githubDenied": "GitHub oturum açma isteği reddedildi.",
  "error.connector.githubCodeExpired": "GitHub kodunun süresi doldu. GitHub'a tekrar bağlanın.",
  "error.connector.githubDeviceFlowDisabled": "GitHub Uygulaması cihazla oturum açmaya izin vermiyor.",
  "error.connector.githubClientUnknown": "GitHub bu GitHub Uygulamasının İstemci Kimliğini (Client ID) bilmiyor.",
  "error.connector.githubUnexpected": "GitHub beklenmeyen bir yanıt gönderdi: {detail}",
  "error.connector.githubUnreachable": "Pokebots GitHub'a ulaşamıyor: {detail}",
  "error.connector.githubExpired": "GitHub bağlantısının süresi doldu. GitHub'a tekrar bağlanın.",
  "error.connector.githubFileUnreadable": "GitHub bağlantı dosyası okunamıyor.",
  "error.connector.githubFileTooLarge": "GitHub bağlantı dosyası çok büyük.",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer bağlı değil. Sunucu sahibinden veya bir yöneticiden Pokebots’ta oturum açmasını ya da Sunucu ayarları > Bulut bilgisayarlar bölümünde bir API anahtarı eklemesini iste.",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer bağlı değil. Pokebots'a giriş yapın veya Sunucu ayarları > Bulut bilgisayarlar bölümünde bir API anahtarı ekleyin.",
  "error.connector.onePasswordCliMissing":
    "Pokebots 1Password CLI'yi bulamıyor. Yükleyin ve 1Password uygulamasında entegrasyonunu açın ya da bir hizmet hesabı belirteci kullanın.",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots 1Password CLI'yi yükleyemedi. İnternet bağlantısını kontrol edin, ardından tekrar deneyin.",
  "error.connector.onePasswordCliSignedOut":
    "1Password CLI'de oturum açılmamış. 1Password uygulamasında entegrasyonunu açın, ardından yeniden bağlanın.",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots, 1Password uygulamasına ulaşamıyor. 1Password'ü açın ve kilidini açın. Settings > Developer bölümünde “Integrate with 1Password CLI” seçeneğinin açık olduğundan emin olun. Ardından yeniden deneyin.",
  "error.connector.onePasswordCliFailed": "1Password CLI başarısız oldu: {detail}",
  "error.connector.onePasswordCliForbidden":
    "1Password hesabınız paylaşılan kasayı veya bir hizmet hesabı oluşturmanıza izin vermiyor. Hesabın sahibinden veya yöneticisinden bu izni isteyin ya da bir hizmet hesabı belirteci isteyip “Belirteç kullan” düğmesine tıklayın.",
  "error.connector.onePasswordUnexpected": "1Password beklenmeyen bir yanıt gönderdi: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password hizmet hesabı belirtecini kabul etmedi.",
  "error.connector.onePasswordUnreachable":
    "Pokebots 1Password'e bağlanamadı. İnternet bağlantısını kontrol edin, ardından tekrar deneyin.",
  "error.connector.onePasswordRateLimited":
    "1Password çok fazla istek aldı. Birkaç dakika bekleyin, ardından tekrar deneyin.",
  "error.connector.onePasswordNoVault":
    "Hizmet hesabı bir kasayı okuyamıyor. Ona bir kasaya erişim verin, ardından tekrar deneyin.",
  "error.connector.onePasswordFileUnreadable": "1Password bağlantı dosyası okunamıyor.",
  "error.connector.onePasswordFileTooLarge": "1Password bağlantı dosyası çok büyük.",
  "error.connector.onePasswordMachineNeedsConnection": "Önce bu bilgisayarda 1Password'ü bağlayın.",
  "error.connector.onePasswordMachineChooseAccount":
    "1Password CLI birden fazla hesapta oturum açmış. Bu bilgisayarda 1Password bağlantısını kesin, CLI ile yeniden bağlayın ve bir hesap seçin.",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots sunucuya ulaşamıyor. Sunucunun çevrimiçi olduğundan emin olun, sonra yeniden deneyin.",
  "error.connector.onePasswordMachineNotConnected": "Sunucu 1Password'e bağlanmadı.",
  "error.connector.bitwardenFailed":
    "Bitwarden okunamadı. bw CLI'yi yükleyin, oturum açın, kilidini açın ve Shared with Pokebots adlı bir klasör oluşturun. Yeni bir oturum anahtarıyla bağlanın.",
  "error.connector.bitwardenCliMissing":
    "Pokebots, Bitwarden CLI'yı bulamıyor. bw'yi kurun, yeni bir terminalde çalıştığından emin olun ve yeniden bağlanın.",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden'da Shared with Pokebots adında tam olarak bir klasör olmalı. Klasörü oluşturun veya fazla olanı kaldırın, ardından yeniden bağlanın.",
  "error.connector.bitwardenHostInput":
    "Bir HTTPS sunucu adresi, API anahtarının client_id ve client_secret değerlerini ve ana parolayı girin.",
  "error.connector.bitwardenHostFailed":
    "Bu sunucuda Bitwarden açılamadı. Sunucu adresini, API anahtarını ve ana parolayı kontrol edin ve bir klasörün adının Shared with Pokebots olduğundan emin olun. Sonra tekrar bağlanın.",
  "error.connector.bitwardenCliInstallFailed":
    "Bu sunucuya Bitwarden CLI yüklenemedi. Ağ bağlantısını kontrol edin, sonra tekrar bağlanın.",
  "error.connector.bitwardenFileUnreadable": "Bitwarden bağlantı dosyası okunamıyor.",
  "error.connector.passwordManagerUnknown": "Pokebots bu parola yöneticisini tanımıyor.",
  "error.connector.passwordManagerMethod": "Bu parola yöneticisi bu yolla bağlanamaz.",
  "error.connector.passwordManagerNoSignIn": "Açık bir oturum açma sayfası yok. Yeniden bağlanın.",
  "error.connector.protonPassFailed": "Proton Pass bağlanamadı. Yeniden bağlanın.",
  "error.connector.protonPassCliInstallFailed":
    "Proton Pass CLI yüklenemedi. Ağ bağlantısını kontrol edin, ardından yeniden bağlanın.",
  "error.connector.protonPassPlan":
    "Proton planınız Proton Pass CLI kullanımına izin vermiyor. Planı değiştirin, ardından yeniden bağlanın.",
  "error.connector.protonPassPlanMissing":
    "Proton planınız Proton Pass CLI'yi içermiyor. Pass Plus içeren bir Proton planı gerekir. Planı değiştirin, ardından yeniden bağlanın.",
  "error.connector.protonPassExpired": "Proton Pass erişimi sona erdi. Yeniden bağlanın.",
  "error.connector.protonPassKeyInvalid": "pst_ ile başlayan bir Proton Pass erişim anahtarı girin.",
  "error.connector.protonPassExtraPassword": "Ek parola doğru değil. Yeniden girin.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass ek parola istemedi.",
  "error.connector.protonPassFileUnreadable": "Proton Pass bağlantı dosyası okunamıyor.",
  "error.connector.protonPassSignInTimeout": "Proton oturum açma işlemi çok uzun sürdü. Yeniden bağlanın.",
  "error.connector.protonPassSetupFailed":
    "Proton Pass'te Shared with Pokebots kasası veya erişim anahtarı oluşturulamadı. Yeniden bağlanın.",
  "error.connector.keeperFailed": "Keeper bağlanamadı. Yeniden bağlanın.",
  "error.connector.keeperCliInstallFailed":
    "Keeper Commander yüklenemedi. Ağ bağlantısını kontrol edin, ardından yeniden bağlanın.",
  "error.connector.keeperPassword": "E-posta veya ana parola doğru değil.",
  "error.connector.keeperCode": "Kod doğru değil. Yeniden girin.",
  "error.connector.keeperCodeNotAsked": "Keeper kod istemedi.",
  "error.connector.keeperNotApproved": "Bu cihaz Keeper'da henüz onaylanmadı. Onaylayın, sonra Devam'a basın.",
  "error.connector.keeperExpired": "Bu bilgisayardaki Keeper oturumu sona erdi. Yeniden bağlanın.",
  "error.connector.keeperPlan":
    "Keeper yöneticiniz bu hesap için Keeper Commander'a izin vermiyor. İzin vermesini isteyin, ardından yeniden bağlanın.",
  "error.connector.keeperSso": "SSO ile oturum açan Keeper hesapları henüz bağlanamıyor.",
  "error.connector.keeperTwoFactorUnsupported":
    "Bu hesabın iki adımlı doğrulama yöntemi yazılan bir kodu kabul etmiyor. Keeper'da bir kimlik doğrulama uygulaması veya kısa mesaj ekleyin, ardından yeniden bağlanın.",
  "error.connector.keeperLocked":
    "Keeper bu hesabı veya bu cihazı kilitledi. Kilidi açmak için Keeper'ı açın, ardından yeniden bağlanın.",
  "error.connector.keeperThrottled":
    "Keeper bir sonraki oturum açmadan önce birkaç dakika beklemenizi istiyor. Daha sonra yeniden bağlanın.",
  "error.connector.keeperPersistentLogin":
    'Keeper yöneticiniz Pokebots\'un ihtiyaç duyduğu "Stay logged in" özelliğini kapattı. İzin vermesini isteyin, sonra yeniden bağlanın.',
  "error.connector.keeperSignInTimeout": "Keeper oturum açma işlemi çok uzun sürdü. Yeniden bağlanın.",
  "error.connector.keeperFileUnreadable": "Keeper bağlantı dosyası okunamıyor.",
  "error.connector.keeperKsmToken":
    "Bu bir Keeper Secrets Manager tek kullanımlık erişim belirteci değil. Bu makine için yeni bir belirteç oluşturup yapıştırın.",
  "error.connector.keeperKsmTokenRejected":
    "Keeper tek kullanımlık erişim belirtecini kabul etmedi. Bir belirteç bir kez çalışır ve 60 dakika sonra sona erer. Bu makine için yeni bir belirteç oluşturun.",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager bu makinenin erişimini kaldırdı. Keeper'ı kuran bilgisayarda bu makine için yeni bir belirteç oluşturun.",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager yanıt vermedi. Daha sonra tekrar deneyin.",
  "error.connector.keeperKsmOff":
    "Bu hesapta Keeper Secrets Manager açık değil. Bir Keeper yöneticisi Admin Console'da Secrets Manager eklentisini açar. Sonra tekrar deneyin.",
  "error.connector.keeperKsmPrivateFolder":
    "Kasanızda “{folder}” adlı özel bir klasör var. Adını değiştirip tekrar deneyin: Pokebots bu adla paylaşılan bir klasör oluşturur.",
  "error.connector.keeperAccountNeeded": "Önce bu bilgisayarda hesabınızla Keeper'a giriş yapın.",
} as const satisfies PartialTranslation<typeof source>;
