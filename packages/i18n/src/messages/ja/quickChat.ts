import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "クイックチャット",
  "quickChat.agent.switch": "エージェントを変更。現在: {name}",
  "quickChat.agent.search": "エージェントを検索",
  "quickChat.agent.noMatch": "「{query}」という名前のエージェントはありません",
  "quickChat.agent.none": "このサーバーにはまだエージェントがいません",
  "quickChat.agent.nonePlaceholder": "エージェントにメッセージ",
  "quickChat.openInApp": "Pokebots で開く",
  "quickChat.point.start": "指してチャット",
  "quickChat.point.stop": "指すのをやめる",
  "quickChat.picks.label": "画面から選択した部分",
  "quickChat.picks.remove": "{name}を削除",
  "quickChat.picks.region": "画面の一部",
  "quickChat.picks.pending": "画像を撮影中…",
  "quickChat.picks.sendsWith": "メッセージと一緒に送信: {parts}",
  "quickChat.picks.picture": "この部分の画像",
  "quickChat.picks.appName": "アプリ名",
  "quickChat.picks.windowTitle": "ウィンドウのタイトル",
  "quickChat.picks.page": "ページのタイトルとアドレス",
  "quickChat.picks.selectedText": "選択したテキスト",
  "quickChat.pickError.failed": "画面から選択できませんでした。もう一度お試しください。",
  "quickChat.pickError.limit": { other: "画面の選択は {count} か所までです。" },
  "quickChat.permission.screen": "選択した部分を撮影するには、Pokebots に画面収録の許可が必要です。",
  "quickChat.permission.accessibility":
    "ポインタの下の項目を見つけるには、Pokebots にアクセシビリティの許可が必要です。",
  "quickChat.permission.open": "システム設定を開く",
} as const satisfies PartialTranslation<typeof source>;
