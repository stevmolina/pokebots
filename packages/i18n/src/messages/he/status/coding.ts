import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "מעקב קוד",
  "status.coding.ask.noPullRequest":
    "הסוכן עצר, אבל אין בקשת משיכה לעבודה הזו. המארח העיר אותו {attempts} פעמים ללא התקדמות. יש לומר לו מה לעשות עכשיו, או לבטל את העבודה.",
  "status.coding.ask.notMerged":
    "{pullRequests} לא מוזג אל {base}. המארח העיר את הסוכן {attempts} פעמים ללא התקדמות. אפשר למזג ב-GitHub, או לומר לסוכן מה חוסם.",
  "status.coding.ask.draft":
    "{pullRequests} עדיין טיוטה. המארח העיר את הסוכן {attempts} פעמים ללא התקדמות. יש לומר לו מה חסר, או לסמן את בקשת המשיכה ב-GitHub כמוכנה.",
  "status.coding.ask.checksFailed":
    "הבדיקות של {pullRequests} נכשלות, והסוכן לא הצליח לתקן אותן ב-{attempts} ניסיונות. יש לומר לו איך להמשיך, או לתקן את הבדיקות ב-GitHub.",
  "status.coding.ask.conflict":
    "ב-{pullRequests} יש התנגשויות מיזוג, והסוכן לא הצליח לפתור אותן ב-{attempts} ניסיונות. יש לומר לו אילו שינויים לשמור, או לפתור אותן ב-GitHub.",
  "status.coding.ask.changesRequested":
    "בסקירה של {pullRequests} התבקשו שינויים, והסוכן לא התקדם ב-{attempts} ניסיונות. יש לומר לו איך להגיב לסקירה.",
  "status.coding.ask.closed":
    "{pullRequests} נסגר ללא מיזוג. אפשר לפתוח אותו מחדש ב-GitHub, לבקש מהסוכן לפתוח בקשה חדשה, או לבטל את העבודה.",
  "status.coding.ask.wrongBase":
    "{pullRequests} לא מכוון אל {base}, ולכן העבודה עדיין לא שם. יש לומר לסוכן באיזה ענף העבודה צריכה להיות.",
  "status.coding.ask.waitingChecks":
    "GitHub עדיין ממתין לבדיקות של {pullRequests} אחרי יותר מ-{hours} שעות. אפשר לבדוק ב-GitHub, או לומר לסוכן מה לעשות.",
  "status.coding.ask.waitingReview":
    "GitHub דורש סקירה מאשרת לפני המיזוג של {pullRequests}. הסוכן לא יכול לאשר את העבודה של עצמו. אחרי אישור ב-GitHub המארח ימשיך ללא תשובה כאן.",
  "status.coding.ask.githubUnreadable":
    "המארח לא הצליח לקרוא את {pullRequests} ב-GitHub במשך {minutes} דקות. יש לבדוק ש-GitHub מחובר ויכול לפתוח את המאגר הזה. המארח ינסה שוב בעצמו.",
  "status.coding.ask.deployment":
    "הקוד של {pullRequests} מוזג, אבל שום דבר לא מוכיח שהוא נפרס. יש לבדוק את הגרסה הפעילה ואז לענות כאן.",
  "status.coding.ask.report":
    "העבודה הושלמה ב-GitHub: {pullRequests}. הסוכן לא דיווח לך על התוצאה. אפשר לשאול אותו שוב, או לסגור את העבודה הזו.",
  "status.coding.ask.tooManyTurns":
    "המארח העיר את הסוכן {attempts} פעמים מאז ההודעה האחרונה שלך, והעבודה עדיין לא הושלמה. חסר עכשיו: {pullRequests}. יש לומר לסוכן איך להמשיך, או לבטל את העבודה.",
  "status.coding.answer.tryAgain": "לנסות שוב",
  "status.coding.answer.checkAgain": "לבדוק שוב",
  "status.coding.answer.leaveOpen": "להשאיר את בקשת המשיכה פתוחה",
  "status.coding.answer.cancel": "לבטל את העבודה הזו",
  "status.coding.answer.itIsLive": "זה באוויר",
  "status.coding.answer.markDone": "לסגור את העבודה הזו כגמורה",
  "status.coding.value.defaultBranch": "ענף ברירת המחדל",
  "status.coding.value.noPullRequest": "בקשת משיכה",
} as const satisfies PartialTranslation<typeof source>;
