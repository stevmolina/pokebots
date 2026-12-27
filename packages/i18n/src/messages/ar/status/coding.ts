import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "متابعة البرمجة",
  "status.coding.ask.noPullRequest":
    "توقف الوكيل، لكن لا يوجد طلب سحب لهذا العمل. أيقظه المضيف {attempts} مرات دون تقدم. أخبره بما يفعله بعد ذلك، أو ألغِ العمل.",
  "status.coding.ask.notMerged":
    "لم يُدمج {pullRequests} في {base}. أيقظ المضيف الوكيل {attempts} مرات دون تقدم. يمكنك دمجه على GitHub، أو إخبار الوكيل بما يعيقه.",
  "status.coding.ask.draft":
    "لا يزال {pullRequests} مسودة. أيقظ المضيف الوكيل {attempts} مرات دون تقدم. أخبره بما ينقص، أو ضع علامة جاهز على طلب السحب في GitHub.",
  "status.coding.ask.checksFailed":
    "تفشل فحوصات {pullRequests}، ولم يتمكن الوكيل من إصلاحها في {attempts} محاولات. أخبره كيف يتابع، أو أصلح الفحوصات على GitHub.",
  "status.coding.ask.conflict":
    "في {pullRequests} تعارضات دمج، ولم يتمكن الوكيل من حلها في {attempts} محاولات. أخبره بالتغييرات التي يجب الاحتفاظ بها، أو حلها على GitHub.",
  "status.coding.ask.changesRequested":
    "طلب مراجع تغييرات في {pullRequests}، ولم يحرز الوكيل تقدمًا في {attempts} محاولات. أخبره كيف يرد على المراجعة.",
  "status.coding.ask.closed":
    "أُغلق {pullRequests} دون دمج. أعد فتحه على GitHub، أو اطلب من الوكيل فتح طلب جديد، أو ألغِ العمل.",
  "status.coding.ask.wrongBase":
    "لا يذهب {pullRequests} إلى {base}، لذلك العمل ليس هناك بعد. أخبر الوكيل بالفرع الذي يجب أن يحتوي على العمل.",
  "status.coding.ask.waitingChecks":
    "لا يزال GitHub ينتظر فحوصات {pullRequests} بعد أكثر من {hours} ساعات. راجع الفحوصات على GitHub، أو أخبر الوكيل بما يفعله.",
  "status.coding.ask.waitingReview":
    "يحتاج GitHub إلى مراجعة موافِقة قبل دمج {pullRequests}. لا يمكن للوكيل الموافقة على عمله. وافق عليه على GitHub، ويتابع المضيف دون إجابة هنا.",
  "status.coding.ask.githubUnreadable":
    "لم يتمكن المضيف من قراءة {pullRequests} على GitHub لمدة {minutes} دقيقة. تحقق من أن GitHub متصل ويمكنه فتح هذا المستودع. يحاول المضيف مرة أخرى تلقائيًا.",
  "status.coding.ask.deployment":
    "دُمج كود {pullRequests}، لكن لا شيء يثبت أنه نُشر. تحقق من الإصدار الذي يعمل، ثم أجب هنا.",
  "status.coding.ask.report":
    "اكتمل العمل على GitHub: {pullRequests}. لم يبلغك الوكيل بالنتيجة. اسأله مرة أخرى، أو أغلق هذا العمل.",
  "status.coding.ask.tooManyTurns":
    "أيقظ المضيف الوكيل {attempts} مرات منذ رسالتك الأخيرة، ولم يكتمل العمل بعد. الناقص الآن: {pullRequests}. أخبر الوكيل كيف يتابع، أو ألغِ العمل.",
  "status.coding.answer.tryAgain": "حاول مرة أخرى",
  "status.coding.answer.checkAgain": "تحقق مرة أخرى",
  "status.coding.answer.leaveOpen": "اترك طلب السحب مفتوحًا",
  "status.coding.answer.cancel": "ألغِ هذا العمل",
  "status.coding.answer.itIsLive": "إنه منشور",
  "status.coding.answer.markDone": "أغلق هذا العمل كمكتمل",
  "status.coding.value.defaultBranch": "الفرع الافتراضي",
  "status.coding.value.noPullRequest": "طلب سحب",
} as const satisfies PartialTranslation<typeof source>;
