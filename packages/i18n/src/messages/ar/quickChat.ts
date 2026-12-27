import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "دردشة سريعة",
  "quickChat.agent.switch": "تغيير الوكيل. الحالي: {name}",
  "quickChat.agent.search": "البحث عن وكلاء",
  "quickChat.agent.noMatch": "لا يوجد وكيل باسم «{query}»",
  "quickChat.agent.none": "لا يوجد وكلاء على هذا الخادم بعد",
  "quickChat.agent.nonePlaceholder": "راسل وكيلك",
  "quickChat.openInApp": "فتح في Pokebots",
  "quickChat.point.start": "أشِر ودردش",
  "quickChat.point.stop": "إيقاف التأشير",
  "quickChat.picks.label": "محدد من شاشتك",
  "quickChat.picks.remove": "إزالة {name}",
  "quickChat.picks.region": "جزء من الشاشة",
  "quickChat.picks.pending": "جارٍ التقاط الصورة…",
  "quickChat.picks.sendsWith": "يُرسل مع رسالتك: {parts}",
  "quickChat.picks.picture": "صورة لهذا الجزء",
  "quickChat.picks.appName": "اسم التطبيق",
  "quickChat.picks.windowTitle": "عنوان النافذة",
  "quickChat.picks.page": "عنوان الصفحة ورابطها",
  "quickChat.picks.selectedText": "النص المحدد",
  "quickChat.pickError.failed": "تعذّر التحديد من شاشتك. حاول مرة أخرى.",
  "quickChat.pickError.limit": {
    zero: "لا يمكنك تحديد أي جزء من شاشتك.",
    one: "يمكنك تحديد جزء واحد من شاشتك.",
    two: "يمكنك تحديد جزأين من شاشتك كحد أقصى.",
    few: "يمكنك تحديد {count} أجزاء من شاشتك كحد أقصى.",
    many: "يمكنك تحديد {count} جزءًا من شاشتك كحد أقصى.",
    other: "يمكنك تحديد {count} جزء من شاشتك كحد أقصى.",
  },
  "quickChat.sendFailed": "لم تُرسل رسالتك إلى {name}.",
  "quickChat.permission.screen": "يحتاج Pokebots إلى إذن تسجيل الشاشة لالتقاط صورة لما تحدده.",
  "quickChat.permission.accessibility":
    "فعّل تسهيلات الاستخدام لتحديد زر أو صورة أو نص بمفرده. بدونها تحدد نوافذ كاملة.",
  "quickChat.permission.restart": "إذا لم يعمل بعد تفعيله، أعد تشغيل Pokebots.",
  "quickChat.permission.open": "فتح إعدادات النظام",
} as const satisfies PartialTranslation<typeof source>;
