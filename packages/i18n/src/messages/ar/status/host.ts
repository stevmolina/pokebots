import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "تم تسجيل Pokebots هذا للوصول عبر WebRTC.",
  "status.host.keyRotated": "تغيّر مفتاح الخادم. تبقى الأجهزة المقترنة مقترنة.",
  "status.host.identityUpdated": "تم تحديث هوية الخادم.",
  "status.host.starting": "جارٍ تشغيل مضيف WebRTC…",
  "status.host.ready": "Pokebots هذا جاهز لاتصالات WebRTC.",
  "status.host.signalLost": "لا يمكن للأجهزة الأخرى الوصول إلى Pokebots هذا الآن. سيتصل مرة أخرى.",
  "status.host.stopping": "جارٍ جعل Pokebots هذا خاصًا…",
  "status.host.private": "Pokebots هذا خاص.",
  "status.host.removed": "أُزيل Pokebots هذا من حسابك. انشره مرة أخرى لمشاركته.",
  "status.host.bridgeRoomNotice": "قناة تتشاركها خوادم Pokebots. كل رسالة تذكر خادمها.",
  "status.host.bridgeJoinedNote": "أضاف {person} القناة #{channel} على {server}.",
  "status.host.bridgeLeftNote": "غادر {server} هذه الغرفة.",
  "status.host.bridgeLinkedNote":
    "ربط {person} هذه القناة بالغرفة {room}. الرسائل هنا تذهب الآن إلى كل خادم في الغرفة.",
  "status.host.bridgeUnlinkedNote": "ألغى {person} ربط هذه القناة بالغرفة {room}.",
  "status.host.sharedRoomStopped": "توقفت البوتات عند الحد. أرسل رسالة لتتابع.",
  "status.host.sharedRoomNoToolFree":
    "لا أستطيع الرد هنا بعد. يمكن لمالكي تغيير ذلك: من الإعدادات، افتح المزوّدون واربط Claude أو ChatGPT أو DeepSeek أو OpenRouter.",
  "status.host.sharedRoomGuestBusy": "هناك طلبات كثيرة على البوتات هنا. حاول لاحقًا.",
  "status.host.sharedRoomAskedOwner": "سألت مالكي.",
  "status.host.sharedRoomOwnerWaiting": "ما زلت أنتظر ردًا من مالكي. اسألني مرة أخرى لاحقًا.",
  "status.host.sharedRoomActionStarted": "يعمل {agent} على الإجراء الذي وافقت عليه. ستصلك النتيجة وحدك.",
  "status.host.sharedRoomActionFailed": "لم يُكمل {agent} الإجراء الذي وافقت عليه. تعرض جلسته السبب.",
  "status.host.sharedRoomActionNotStarted":
    "لم يبدأ {agent} الإجراء الذي وافقت عليه. قد تكون لديه جلسات مفتوحة كثيرة، أو لم يعد في هذه الغرفة.",
  "status.host.sharedRoomActionKept":
    "أنهى {agent} الإجراء الذي وافقت عليه، لكنه لا يستطيع الإجابة في هذه الغرفة الآن. النتيجة موجودة في جلسته.",
  "status.host.sharedRoomUnreadable": "لم أتمكن من الإجابة عن ذلك. اسألني مرة أخرى بطريقة مختلفة.",
  "status.host.sharedRoomFileUnavailable": "الملف غير متاح: {name}",
  "status.host.sharedRoomJoined": "انضم {person} إلى الغرفة.",
  "status.host.sharedRoomLeft": "غادر {person} الغرفة.",
  "status.host.sharedRoomMemberRemoved": "أُزيل {person} من الغرفة.",
  "status.host.sharedRoomRenamed": "أصبح اسم الغرفة {name}.",
  "status.host.sharedRoomNewOwner": "أصبح {person} مالك الغرفة.",
} as const satisfies PartialTranslation<typeof source>;
