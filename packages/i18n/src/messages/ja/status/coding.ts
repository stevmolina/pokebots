import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/coding";

export const messages = {
  "status.coding.sender": "コーディングの追跡",
  "status.coding.ask.noPullRequest":
    "エージェントは停止しましたが、この作業のプルリクエストがありません。ホストが{attempts}回起動しましたが、進展がありませんでした。次にすることを伝えるか、作業をキャンセルしてください。",
  "status.coding.ask.notMerged":
    "{pullRequests}は{base}にマージされていません。ホストがエージェントを{attempts}回起動しましたが、進展がありませんでした。GitHubでマージするか、妨げている原因をエージェントに伝えてください。",
  "status.coding.ask.draft":
    "{pullRequests}はまだ下書きです。ホストがエージェントを{attempts}回起動しましたが、進展がありませんでした。足りないものを伝えるか、GitHubでプルリクエストを準備完了にしてください。",
  "status.coding.ask.checksFailed":
    "{pullRequests}のチェックが失敗しており、エージェントは{attempts}回試しても修正できませんでした。続け方を伝えるか、GitHubでチェックを修正してください。",
  "status.coding.ask.conflict":
    "{pullRequests}にマージの競合があり、エージェントは{attempts}回試しても解決できませんでした。残す変更を伝えるか、GitHubで解決してください。",
  "status.coding.ask.changesRequested":
    "レビュアーが{pullRequests}の変更を求めましたが、エージェントは{attempts}回試しても進められませんでした。レビューへの対応方法を伝えてください。",
  "status.coding.ask.closed":
    "{pullRequests}はマージされずにクローズされました。GitHubで再オープンするか、エージェントに新しいものを開くよう伝えるか、作業をキャンセルしてください。",
  "status.coding.ask.wrongBase":
    "{pullRequests}のマージ先は{base}ではないため、作業はまだそこにありません。作業を入れるブランチをエージェントに伝えてください。",
  "status.coding.ask.waitingChecks":
    "GitHubは{hours}時間以上たっても{pullRequests}のチェックを待っています。GitHubでチェックを確認するか、エージェントにすることを伝えてください。",
  "status.coding.ask.waitingReview":
    "{pullRequests}をマージする前に、GitHubで承認レビューが必要です。エージェントは自分の作業を承認できません。GitHubで承認すると、ここで回答しなくてもホストが続行します。",
  "status.coding.ask.githubUnreadable":
    "ホストは{minutes}分間、GitHubで{pullRequests}を読み取れませんでした。GitHubが接続され、このリポジトリを開けることを確認してください。ホストは自動で再試行します。",
  "status.coding.ask.deployment":
    "{pullRequests}のコードはマージされましたが、デプロイされた証拠がありません。実行中のバージョンを確認してから、ここで回答してください。",
  "status.coding.ask.report":
    "GitHubでの作業は完了しました: {pullRequests}。エージェントは結果を報告していません。もう一度聞くか、この作業を終了してください。",
  "status.coding.ask.tooManyTurns":
    "最後のメッセージの後、ホストがエージェントを{attempts}回起動しましたが、作業はまだ完了していません。足りないもの: {pullRequests}。続け方をエージェントに伝えるか、作業をキャンセルしてください。",
  "status.coding.answer.tryAgain": "もう一度試す",
  "status.coding.answer.checkAgain": "もう一度確認する",
  "status.coding.answer.leaveOpen": "プルリクエストを開いたままにする",
  "status.coding.answer.cancel": "この作業をキャンセル",
  "status.coding.answer.itIsLive": "公開済みです",
  "status.coding.answer.markDone": "この作業を完了として閉じる",
  "status.coding.value.defaultBranch": "デフォルトブランチ",
  "status.coding.value.noPullRequest": "プルリクエスト",
} as const satisfies PartialTranslation<typeof source>;
