import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "צ'אט מאפליקציה אחרת לא יכול להשתמש במכשירים.",
  "error.shiply.agentNotLinked": "לאדם שביקש אין חשבון Shiply מקושר. אפשר לקשר חשבון תחת מכשירים.",
  "error.shiply.agentSeveralPeople":
    "כמה אנשים ביקשו בתור הזה, ולכן הסוכן לא יכול להשתמש בחשבון Shiply. אדם אחד צריך לשלוח את הבקשה.",
  "error.shiply.badAnswer": "Shiply שלח תשובה שהאפליקציה הזו לא יכולה לקרוא.",
  "error.shiply.codeExpired": "תוקף קוד הקישור פג. התחילו את הקישור מחדש.",
  "error.shiply.costChanged": "עלות המכשיר השתנתה. קראו אותה שוב לפני האישור.",
  "error.shiply.failed": "הפעולה ב-Shiply נכשלה.",
  "error.shiply.linkDenied": "הקישור נדחה בדף Shiply.",
  "error.shiply.linkExpired": "הקישור ל-Shiply הסתיים. קשרו את החשבון מחדש.",
  "error.shiply.linkFailed": "לא ניתן היה לשמור את הקישור ל-Shiply במחשב הזה.",
  "error.shiply.linkRevoked": "הקישור הזה הוסר ב-Shiply. קשרו את החשבון מחדש.",
  "error.shiply.notLinked": "אין חשבון Shiply מקושר.",
  "error.shiply.offerOff": "המחשב הזה לא מציע את המכשירים שלו. הפעילו זאת תחת מכשירים.",
  "error.shiply.offerUnsupported": "במחשב הזה אין סימולטורים להציע.",
  "error.shiply.offline": "לא ניתן להגיע ל-Shiply. נסו שוב מאוחר יותר.",
  "error.shiply.ownerOnly": "רק הבעלים של המחשב הזה יכול להציע את המכשירים שלו.",
  "error.shiply.refused": "Shiply דחה את הבקשה ({code}).",
  "error.shiply.replayNotReady": "ההקלטה עדיין לא מוכנה.",
  "error.shiply.requestEnded": "בקשת האישור הזו הסתיימה. הפעילו את המכשיר מחדש.",
  "error.shiply.requestNotFound": "בקשת האישור הזו לא נמצאה.",
  "error.shiply.unavailable": "Shiply לא זמין בשרת הזה.",
} as const satisfies PartialTranslation<typeof source>;
