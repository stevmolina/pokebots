import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  // Status lines of the WebRTC host.
  "status.host.registered": "ה-Pokebots הזה נרשם לגישת WebRTC.",
  "status.host.keyRotated": "מפתח השרת השתנה. המכשירים המותאמים נשארים מותאמים.",
  "status.host.identityUpdated": "זהות השרת עודכנה.",
  "status.host.starting": "מפעיל את מארח ה-WebRTC…",
  "status.host.ready": "ה-Pokebots הזה מוכן לחיבורי WebRTC.",
  "status.host.signalLost": "מכשירים אחרים לא יכולים להגיע ל-Pokebots הזה כרגע. הוא מתחבר שוב.",
  "status.host.stopping": "הופך את ה-Pokebots הזה לפרטי…",
  "status.host.private": "ה-Pokebots הזה פרטי.",
  "status.host.removed": "ה-Pokebots הזה הוסר מהחשבון שלך. יש לפרסם אותו שוב כדי לשתף אותו.",
  "status.host.bridgeRoomNotice": "ערוץ ששרתי Pokebots משתפים. כל הודעה מציינת את השרת שלה.",
  "status.host.bridgeJoinedNote": "{person} הוסיף/ה את #{channel} ב־{server}.",
  "status.host.bridgeLeftNote": "{server} עזב את החדר.",
  "status.host.bridgeLinkedNote": "{person} קישר/ה את הערוץ לחדר {room}. מעכשיו הודעות כאן נשלחות לכל שרת בחדר.",
  "status.host.bridgeUnlinkedNote": "{person} ביטל/ה את קישור הערוץ לחדר {room}.",
  "status.host.sharedRoomStopped": "הבוטים נעצרו במגבלה. שלחו הודעה כדי שימשיכו.",
  "status.host.sharedRoomNoToolFree":
    "אינני יכול לענות כאן עדיין. הבעלים שלי יכול לשנות זאת: בהגדרות, לפתוח את ספקים ולחבר את Claude, ChatGPT, DeepSeek או OpenRouter.",
  "status.host.sharedRoomGuestBusy": "יש כאן יותר מדי בקשות לבוטים. נסו שוב מאוחר יותר.",
  "status.host.sharedRoomAskedOwner": "שאלתי את הבעלים שלי.",
  "status.host.sharedRoomOwnerWaiting": "אני עדיין מחכה לתשובה מהבעלים שלי. אפשר לשאול אותי שוב מאוחר יותר.",
  "status.host.sharedRoomActionStarted": "{agent} עובד על הפעולה שאישרת. התוצאה תגיע רק אליך.",
  "status.host.sharedRoomActionFailed": "{agent} לא השלים את הפעולה שאישרת. הסיבה מוצגת בסשן שלו.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} לא התחיל את הפעולה שאישרת. ייתכן שיש לו יותר מדי הפעלות פתוחות, או שהוא כבר לא בחדר הזה.",
  "status.host.sharedRoomActionKept":
    "{agent} סיים את הפעולה שאישרת, אבל הוא לא יכול לענות בחדר הזה כרגע. התוצאה נמצאת בהפעלה שלו.",
  "status.host.sharedRoomUnreadable": "לא הצלחתי לענות על זה. אפשר לשאול אותי שוב בדרך אחרת.",
  "status.host.sharedRoomFileUnavailable": "הקובץ לא זמין: {name}",
  "status.host.sharedRoomJoined": "{person} הצטרף לחדר.",
  "status.host.sharedRoomLeft": "{person} עזב את החדר.",
  "status.host.sharedRoomMemberRemoved": "{person} הוסר מהחדר.",
  "status.host.sharedRoomRenamed": "שם החדר הוא עכשיו {name}.",
  "status.host.sharedRoomNewOwner": "{person} הוא עכשיו הבעלים של החדר.",
} as const satisfies PartialTranslation<typeof source>;
