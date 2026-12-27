import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "צ'אט מהיר",
  "quickChat.agent.switch": "החלפת סוכן. כעת: {name}",
  "quickChat.agent.search": "חיפוש סוכנים",
  "quickChat.agent.noMatch": "אין סוכן בשם ”{query}“",
  "quickChat.agent.none": "אין עדיין סוכנים בשרת הזה",
  "quickChat.agent.nonePlaceholder": "כתיבה לסוכן שלך",
  "quickChat.openInApp": "פתיחה ב-Pokebots",
  "quickChat.point.start": "הצבעה וצ'אט",
  "quickChat.point.stop": "הפסקת ההצבעה",
  "quickChat.picks.label": "נבחר מהמסך שלך",
  "quickChat.picks.remove": "הסרת {name}",
  "quickChat.picks.region": "חלק מהמסך",
  "quickChat.picks.pending": "מצלם…",
  "quickChat.picks.sendsWith": "נשלח עם ההודעה שלך: {parts}",
  "quickChat.picks.picture": "תמונה של החלק הזה",
  "quickChat.picks.appName": "שם האפליקציה",
  "quickChat.picks.windowTitle": "כותרת החלון",
  "quickChat.picks.page": "כותרת הדף וכתובתו",
  "quickChat.picks.selectedText": "הטקסט המסומן",
  "quickChat.pickError.failed": "לא ניתן היה לבחור מהמסך. יש לנסות שוב.",
  "quickChat.pickError.limit": {
    one: "אפשר לבחור חלק אחד מהמסך.",
    two: "אפשר לבחור עד שני חלקים מהמסך.",
    other: "אפשר לבחור עד {count} חלקים מהמסך.",
  },
  "quickChat.sendFailed": "ההודעה אל {name} לא נשלחה.",
  "quickChat.permission.screen": "Pokebots זקוק להרשאת הקלטת מסך כדי לצלם את מה שנבחר.",
  "quickChat.permission.accessibility":
    "יש להפעיל נגישות כדי לבחור כפתור, תמונה או טקסט בודד. בלעדיה בוחרים חלונות שלמים.",
  "quickChat.permission.restart": "אם זה עדיין לא עובד אחרי ההפעלה, יש להפעיל מחדש את Pokebots.",
  "quickChat.permission.open": "פתיחת הגדרות המערכת",
} as const satisfies PartialTranslation<typeof source>;
