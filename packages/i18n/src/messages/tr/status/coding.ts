import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "Kod takibi",
  "status.coding.ask.noPullRequest":
    "Ajan durdu ama bu iş için bir pull request yok. Ana makine onu {attempts} kez uyandırdı, ilerleme olmadı. Ona şimdi ne yapacağını söyleyin veya işi iptal edin.",
  "status.coding.ask.notMerged":
    "{pullRequests} birleştirilmedi. Hedef: {base}. Ana makine ajanı {attempts} kez uyandırdı, ilerleme olmadı. GitHub'da birleştirebilir veya ajana neyin engellediğini söyleyebilirsiniz.",
  "status.coding.ask.draft":
    "{pullRequests} hâlâ taslak. Ana makine ajanı {attempts} kez uyandırdı, ilerleme olmadı. Ona neyin eksik olduğunu söyleyin veya pull request'i GitHub'da hazır olarak işaretleyin.",
  "status.coding.ask.checksFailed":
    "{pullRequests} kontrolleri başarısız ve ajan bunları {attempts} denemede düzeltemedi. Ona nasıl devam edeceğini söyleyin veya kontrolleri GitHub'da düzeltin.",
  "status.coding.ask.conflict":
    "{pullRequests} birleştirme çakışmaları içeriyor ve ajan bunları {attempts} denemede çözemedi. Ona hangi değişiklikleri koruyacağını söyleyin veya GitHub'da çözün.",
  "status.coding.ask.changesRequested":
    "Bir gözden geçiren {pullRequests} için değişiklik istedi ve ajan {attempts} denemede ilerleyemedi. Ona incelemeye nasıl yanıt vereceğini söyleyin.",
  "status.coding.ask.closed":
    "{pullRequests} birleştirilmeden kapatıldı. GitHub'da yeniden açın, ajana yenisini açmasını söyleyin veya işi iptal edin.",
  "status.coding.ask.wrongBase":
    "{pullRequests} şu hedefe gitmiyor: {base}. Bu yüzden iş henüz orada değil. Ajana işin hangi dalda olması gerektiğini söyleyin.",
  "status.coding.ask.waitingChecks":
    "GitHub, {hours} saatten uzun süredir {pullRequests} kontrollerini bekliyor. GitHub'da kontrollere bakın veya ajana ne yapacağını söyleyin.",
  "status.coding.ask.waitingReview":
    "GitHub, {pullRequests} birleştirilmeden önce onaylayan bir inceleme istiyor. Ajan kendi işini onaylayamaz. GitHub'da onaylayın; ana makine burada yanıt olmadan devam eder.",
  "status.coding.ask.githubUnreadable":
    "Ana makine {pullRequests} öğesini GitHub'da {minutes} dakika boyunca okuyamadı. GitHub'ın bağlı olduğunu ve bu depoyu açabildiğini kontrol edin. Ana makine kendisi yeniden dener.",
  "status.coding.ask.deployment":
    "{pullRequests} kodu birleştirildi ama dağıtıldığını gösteren bir kanıt yok. Çalışan sürümü kontrol edin, sonra burada yanıtlayın.",
  "status.coding.ask.report":
    "İş GitHub'da tamamlandı: {pullRequests}. Ajan size sonucu bildirmedi. Ona yeniden sorun veya bu işi kapatın.",
  "status.coding.ask.tooManyTurns":
    "Ana makine son mesajınızdan beri ajanı {attempts} kez uyandırdı ve iş hâlâ tamamlanmadı. Şu an eksik olan: {pullRequests}. Ajana nasıl devam edeceğini söyleyin veya işi iptal edin.",
  "status.coding.answer.tryAgain": "Yeniden dene",
  "status.coding.answer.checkAgain": "Yeniden kontrol et",
  "status.coding.answer.leaveOpen": "Pull request'i açık bırak",
  "status.coding.answer.cancel": "Bu işi iptal et",
  "status.coding.answer.itIsLive": "Yayında",
  "status.coding.answer.markDone": "Bu işi tamamlandı olarak kapat",
  "status.coding.value.defaultBranch": "varsayılan dal",
  "status.coding.value.noPullRequest": "bir pull request",
} as const satisfies PartialTranslation<typeof source>;
