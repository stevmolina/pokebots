import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  // Status lines of the WebRTC host.
  "status.host.registered": "この Pokebots を WebRTC アクセス用に登録しました。",
  "status.host.keyRotated": "サーバーキーを変更しました。ペアリング済みのデバイスはそのままです。",
  "status.host.identityUpdated": "サーバーの ID を更新しました。",
  "status.host.starting": "WebRTC ホストを起動しています…",
  "status.host.ready": "この Pokebots は WebRTC 接続の準備ができています。",
  "status.host.signalLost": "現在、ほかのデバイスからこの Pokebots に接続できません。再接続しています。",
  "status.host.stopping": "この Pokebots を非公開にしています…",
  "status.host.private": "この Pokebots は非公開です。",
  "status.host.removed": "この Pokebots はアカウントから削除されました。共有するには、もう一度公開してください。",
  "status.host.bridgeRoomNotice":
    "Pokebots サーバーが共有するチャンネルです。各メッセージに送信元サーバーが書かれます。",
  "status.host.bridgeJoinedNote": "{person} が {server} に #{channel} を追加しました。",
  "status.host.bridgeLeftNote": "{server} がこのルームから抜けました。",
  "status.host.bridgeLinkedNote":
    "{person} がこのチャンネルをルーム {room} にリンクしました。ここのメッセージはルーム内のすべてのサーバーに送られます。",
  "status.host.bridgeUnlinkedNote": "{person} がこのチャンネルとルーム {room} のリンクを解除しました。",
  "status.host.sharedRoomStopped": "ボットは上限で停止しました。続けるにはメッセージを送信してください。",
  "status.host.sharedRoomNoToolFree":
    "ここではまだ回答できません。私の所有者が変更できます。「設定」で「プロバイダー」を開き、Claude、ChatGPT、DeepSeek、OpenRouter のいずれかを接続してください。",
  "status.host.sharedRoomGuestBusy": "ここのボットへのリクエストが多すぎます。後でもう一度お試しください。",
  "status.host.sharedRoomAskedOwner": "オーナーに確認しています。",
  "status.host.sharedRoomOwnerWaiting": "オーナーの返事をまだ待っています。後でもう一度聞いてください。",
  "status.host.sharedRoomActionStarted": "{agent} は承認された操作を実行中です。結果はあなただけに届きます。",
  "status.host.sharedRoomActionFailed":
    "{agent} は承認された操作を完了できませんでした。理由はセッションに表示されます。",
  "status.host.sharedRoomActionNotStarted":
    "{agent} は承認された操作を開始しませんでした。開いているセッションが多すぎるか、このルームにもういない可能性があります。",
  "status.host.sharedRoomActionKept":
    "{agent} は承認された操作を終えましたが、今はこのルームで回答できません。結果はそのセッションにあります。",
  "status.host.sharedRoomUnreadable": "それには答えられませんでした。別の言い方でもう一度聞いてください。",
  "status.host.sharedRoomFileUnavailable": "ファイルを利用できません: {name}",
  "status.host.sharedRoomJoined": "{person} がルームに参加しました。",
  "status.host.sharedRoomLeft": "{person} がルームから退出しました。",
  "status.host.sharedRoomMemberRemoved": "{person} はルームから削除されました。",
  "status.host.sharedRoomRenamed": "ルーム名が {name} になりました。",
  "status.host.sharedRoomNewOwner": "{person} がルームのオーナーになりました。",
} as const satisfies PartialTranslation<typeof source>;
