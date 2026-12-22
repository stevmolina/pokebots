import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "لا يمكن لمحادثة من تطبيق آخر استخدام الأجهزة.",
  "error.shiply.agentNotLinked": "الشخص الذي طلب لا يملك حساب Shiply مرتبطًا. يمكنه ربط حساب من الأجهزة.",
  "error.shiply.agentSeveralPeople":
    "طلب عدة أشخاص في هذا الدور، لذا لا يمكن للوكيل استخدام حساب Shiply. يجب أن يرسل شخص واحد الطلب.",
  "error.shiply.badAnswer": "أرسل Shiply ردًا لا يستطيع هذا التطبيق قراءته.",
  "error.shiply.codeExpired": "انتهت صلاحية رمز الربط. ابدأ الربط من جديد.",
  "error.shiply.costChanged": "تغيرت تكلفة الجهاز. اقرأها مرة أخرى قبل الموافقة.",
  "error.shiply.failed": "فشلت عملية Shiply.",
  "error.shiply.linkDenied": "رُفض الربط في صفحة Shiply.",
  "error.shiply.linkExpired": "انتهى ربط Shiply. اربط حسابك من جديد.",
  "error.shiply.linkFailed": "تعذر حفظ ربط Shiply على هذا الكمبيوتر.",
  "error.shiply.linkRevoked": "أزيل هذا الربط في Shiply. اربط حسابك من جديد.",
  "error.shiply.notLinked": "لا يوجد حساب Shiply مرتبط.",
  "error.shiply.offerOff": "لا يعرض هذا الكمبيوتر أجهزته. فعّل ذلك من الأجهزة.",
  "error.shiply.offerUnsupported": "ليس في هذا الكمبيوتر محاكيات لعرضها.",
  "error.shiply.offline": "تعذر الوصول إلى Shiply. حاول لاحقًا.",
  "error.shiply.ownerOnly": "مالك هذا الكمبيوتر وحده يمكنه عرض أجهزته.",
  "error.shiply.refused": "رفض Shiply الطلب ({code}).",
  "error.shiply.replayNotReady": "التسجيل غير جاهز.",
  "error.shiply.requestEnded": "انتهى طلب الموافقة هذا. ابدأ الجهاز من جديد.",
  "error.shiply.requestNotFound": "لم يُعثر على طلب الموافقة هذا.",
  "error.shiply.unavailable": "Shiply غير متاح على هذا الخادم.",
} as const satisfies PartialTranslation<typeof source>;
