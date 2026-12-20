import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/update";

export const messages = {
  "error.update.unsupported": "التحديثات متاحة في إصدارات سطح المكتب المثبّتة.",
  "error.update.notReady": "لا يوجد تحديث جاهز للتثبيت.",
  "error.update.restartFailed": "تعذّر على Pokebots إعادة التشغيل لتثبيت التحديث.",
  "error.update.restartRequired": "حاول مجددًا أو اخرج من Pokebots عند انتهاء المهام لتثبيت التحديث.",
  "error.update.downloadStalled": "توقف تنزيل التحديث عن الاستجابة. حاول مرة أخرى.",
  "error.update.installFailed": "تعذّر تثبيت التحديث. أغلق Pokebots وأعد فتحه، ثم حاول مرة أخرى.",
  "error.update.jobOff": "التحديثات متوقفة.",
  "error.update.jobStartFailed":
    "تعذّر إعادة تشغيل التحديثات. شغّل scripts/custom-auto-update-setup.sh في نسخة Pokebots.",
  "error.update.buildRetrying": "تعذر الاتصال بالشبكة. سيحاول Pokebots مجددًا تلقائيًا.",
  "error.update.buildFailed": "تعذر إنشاء التحديث. لم يتغير التطبيق المثبت.",
  "error.update.launchFailed": "تعذر تشغيل التحديث. تمت استعادة الإصدار السابق.",
  "error.update.notInstalled": "لم تُثبِّت إعادة التشغيل الأخيرة التحديث. أعد التشغيل للمحاولة مرة أخرى.",
  "error.update.downloadFailed": "تعذّر تنزيل التحديث. حاول مرة أخرى.",
  "error.update.checkFailed": "تعذّر التحقق من وجود تحديثات. حاول مرة أخرى.",
  "error.update.checkStalled": "توقف التحقق من التحديثات عن الاستجابة. حاول مرة أخرى.",
  "error.update.checkOffline": "تعذّر الوصول إلى خدمة التحديث. تحقق من اتصالك بالإنترنت، ثم حاول مرة أخرى.",
  "error.update.checkUnavailable": "لم تستجب خدمة التحديث. سيحاول Pokebots مرة أخرى تلقائيًا خلال بضع دقائق.",
  "error.update.checkNoRelease":
    "لم يُعثر على تحديث منشور لهذه المنصة. سيحاول Pokebots مرة أخرى تلقائيًا خلال بضع دقائق.",
  "error.update.managedByNix": "يثبّت Nix التحديثات لهذه النسخة من Pokebots. حدّثها باستخدام Nix.",
  "error.update.managedByHost": "يثبّت المضيف التحديثات على جهاز Mac هذا. يبقى التحديث جاهزًا حتى تُجرى صيانة المضيف.",
  "error.update.siblingSession":
    "لا تزال جلسة Pokebots أخرى تعمل من هذا التطبيق. أوقف Pokebots في كل حسابات مستخدمي macOS الأخرى أولًا، ثم ثبّت التحديث مرة أخرى.",
  "error.update.siblingSessionSameAccount":
    "لا تزال عملية Pokebots أخرى تعمل في حساب المستخدم هذا. أغلقها، ثم ثبّت التحديث مرة أخرى.",
  "error.update.siblingCheckFailed": "تعذّر التحقق من جلسات Pokebots الأخرى. حاول مرة أخرى قبل التثبيت.",
  "error.update.readOnlyLocation":
    "لا يمكن لـ Pokebots تثبيت التحديثات من هذا الموقع. أغلق Pokebots. في Finder، اسحب Pokebots إلى مجلد التطبيقات (إذا كان موجودًا هناك بالفعل، فاسحبه خارجه ثم أعده إليه). ثم افتح Pokebots وثبّت التحديث مرة أخرى.",
  "error.update.appImageMissing":
    "لا يستطيع Pokebots تثبيت التحديث لأن ملف AppImage الخاص به نُقل أو أُعيدت تسميته أو استُبدل. أغلق Pokebots، ثم افتح ملف AppImage مرة أخرى.",
  "error.update.appImageReadOnly":
    "لا يستطيع Pokebots تثبيت التحديثات في مجلد ملف AppImage الخاص به. أغلق Pokebots، وانقل ملف AppImage إلى مجلد داخل مجلدك الرئيسي، ثم افتحه وثبّت التحديث مرة أخرى.",
  "error.update.remoteDisabled": "التحديثات من مسؤولي الخوادم معطّلة على هذا الحاسوب.",
  "error.update.restartStarted": "يعيد Pokebots التشغيل بالفعل لتثبيت التحديث.",
  "error.update.alreadyRestarting": "يعيد Pokebots التشغيل بالفعل.",
} as const satisfies PartialTranslation<typeof source>;
