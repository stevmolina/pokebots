import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "別のアプリからのチャットではデバイスを使えません。",
  "error.shiply.agentNotLinked": "依頼した人は Shiply アカウントをリンクしていません。「デバイス」でリンクできます。",
  "error.shiply.agentSeveralPeople":
    "このターンでは複数の人が依頼したため、エージェントは Shiply アカウントを使えません。1 人が依頼を送ってください。",
  "error.shiply.badAnswer": "Shiply の応答をこのアプリで読み取れませんでした。",
  "error.shiply.codeExpired": "リンクコードの有効期限が切れました。もう一度リンクを始めてください。",
  "error.shiply.costChanged": "デバイスの料金が変わりました。承認する前にもう一度確認してください。",
  "error.shiply.failed": "Shiply の操作に失敗しました。",
  "error.shiply.linkDenied": "Shiply のページでリンクが拒否されました。",
  "error.shiply.linkExpired": "Shiply のリンクが終了しました。アカウントをもう一度リンクしてください。",
  "error.shiply.linkFailed": "このコンピュータに Shiply のリンクを保存できませんでした。",
  "error.shiply.linkRevoked": "このリンクは Shiply で削除されました。アカウントをもう一度リンクしてください。",
  "error.shiply.notLinked": "Shiply アカウントはリンクされていません。",
  "error.shiply.offerOff": "このコンピュータはデバイスを提供していません。「デバイス」でオンにしてください。",
  "error.shiply.offerUnsupported": "このコンピュータには提供できるシミュレータがありません。",
  "error.shiply.offline": "Shiply に接続できません。後でもう一度お試しください。",
  "error.shiply.ownerOnly": "デバイスを提供できるのは、このコンピュータの所有者だけです。",
  "error.shiply.refused": "Shiply がリクエストを拒否しました（{code}）。",
  "error.shiply.replayNotReady": "録画はまだ準備できていません。",
  "error.shiply.requestEnded": "この承認リクエストは終了しました。デバイスをもう一度開始してください。",
  "error.shiply.requestNotFound": "この承認リクエストが見つかりません。",
  "error.shiply.unavailable": "このサーバーでは Shiply を利用できません。",
} as const satisfies PartialTranslation<typeof source>;
