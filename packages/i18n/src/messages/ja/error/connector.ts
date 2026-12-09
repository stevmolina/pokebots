import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "このビルドの Pokebots には GitHub App がありません。",
  "error.connector.githubDenied": "GitHub へのサインインが拒否されました。",
  "error.connector.githubCodeExpired": "GitHub のコードの有効期限が切れました。もう一度 GitHub に接続してください。",
  "error.connector.githubDeviceFlowDisabled": "この GitHub App はデバイスでのサインインを許可していません。",
  "error.connector.githubClientUnknown": "GitHub はこの GitHub App の Client ID を認識していません。",
  "error.connector.githubUnexpected": "GitHub から予期しない応答がありました: {detail}",
  "error.connector.githubUnreachable": "Pokebots は GitHub に接続できません: {detail}",
  "error.connector.githubExpired": "GitHub の接続の有効期限が切れました。もう一度 GitHub に接続してください。",
  "error.connector.githubFileUnreadable": "GitHub の接続ファイルを読み取れません。",
  "error.connector.githubFileTooLarge": "GitHub の接続ファイルが大きすぎます。",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer に接続していません。サーバーの所有者または管理者に、Pokebots にサインインするか、サーバー設定 > クラウドコンピューターで API キーを追加するよう依頼してください。",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer が接続されていません。Pokebots にサインインするか、サーバー設定 > クラウドコンピューターで API キーを追加してください。",
  "error.connector.onePasswordCliMissing":
    "Pokebots は 1Password CLI を見つけられません。インストールして 1Password アプリで連携をオンにするか、サービスアカウントのトークンを使用してください。",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots は 1Password CLI をインストールできませんでした。インターネット接続を確認してから、もう一度お試しください。",
  "error.connector.onePasswordCliSignedOut":
    "1Password CLI はサインインしていません。1Password アプリで連携をオンにしてから、もう一度接続してください。",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots が 1Password アプリに接続できません。1Password を開いてロックを解除してください。「設定」>「開発者」で「1Password CLI と連携」がオンになっていることを確認し、もう一度お試しください。",
  "error.connector.onePasswordCliFailed": "1Password CLI が失敗しました: {detail}",
  "error.connector.onePasswordCliForbidden":
    "この 1Password アカウントには、共有保管庫やサービスアカウントを作成する権限がありません。アカウントのオーナーまたは管理者にこの権限を依頼するか、サービスアカウントのトークンを受け取って「トークンを使う」をクリックしてください。",
  "error.connector.onePasswordUnexpected": "1Password から予期しない応答がありました: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password はサービスアカウントのトークンを受け付けませんでした。",
  "error.connector.onePasswordUnreachable":
    "Pokebots は 1Password に接続できませんでした。インターネット接続を確認してから、もう一度お試しください。",
  "error.connector.onePasswordRateLimited":
    "1Password へのリクエストが多すぎます。数分待ってから、もう一度お試しください。",
  "error.connector.onePasswordNoVault":
    "サービスアカウントは保管庫を読み取れません。保管庫へのアクセス権を付与してから、もう一度お試しください。",
  "error.connector.onePasswordFileUnreadable": "1Password の接続ファイルを読み取れません。",
  "error.connector.onePasswordFileTooLarge": "1Password の接続ファイルが大きすぎます。",
  "error.connector.onePasswordMachineNeedsConnection": "先にこのコンピューターで 1Password を接続してください。",
  "error.connector.onePasswordMachineChooseAccount":
    "1Password CLI は複数のアカウントにサインインしています。このコンピューターで 1Password の接続を解除し、CLI で再接続してアカウントを選んでください。",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots はサーバーに接続できません。サーバーがオンラインであることを確認してから、もう一度お試しください。",
  "error.connector.onePasswordMachineNotConnected": "サーバーは 1Password に接続しませんでした。",
  "error.connector.bitwardenFailed":
    "Bitwarden を読み取れませんでした。bw CLI をインストールし、サインインしてロックを解除し、Shared with Pokebots という名前のフォルダーを 1 つ作成してください。新しいセッションキーで接続してください。",
  "error.connector.bitwardenCliMissing":
    "Pokebots が Bitwarden CLI を見つけられません。bw をインストールし、新しいターミナルで動くことを確認してから、もう一度接続してください。",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden には Shared with Pokebots という名前のフォルダーがちょうど 1 つ必要です。作成するか余分なフォルダーを削除してから、もう一度接続してください。",
  "error.connector.bitwardenHostInput":
    "HTTPS のサーバーのアドレス、API キーの client_id と client_secret、マスターパスワードを入力してください。",
  "error.connector.bitwardenHostFailed":
    "このサーバーで Bitwarden を開けませんでした。サーバーのアドレス、API キー、マスターパスワードを確認し、Shared with Pokebots という名前のフォルダーが 1 つあることを確認してから、もう一度接続してください。",
  "error.connector.bitwardenCliInstallFailed":
    "このサーバーに Bitwarden CLI をインストールできませんでした。ネットワーク接続を確認してから、もう一度接続してください。",
  "error.connector.bitwardenFileUnreadable": "Bitwarden の接続ファイルを読み取れません。",
  "error.connector.passwordManagerUnknown": "Pokebots はこのパスワードマネージャーに対応していません。",
  "error.connector.passwordManagerMethod": "このパスワードマネージャーはこの方法では接続できません。",
  "error.connector.passwordManagerNoSignIn": "サインインページが開いていません。もう一度接続してください。",
  "error.connector.protonPassFailed": "Proton Pass に接続できませんでした。もう一度接続してください。",
  "error.connector.protonPassCliInstallFailed":
    "Proton Pass CLI をインストールできませんでした。ネットワーク接続を確認してから、もう一度接続してください。",
  "error.connector.protonPassPlan":
    "ご利用の Proton プランでは Proton Pass CLI を使用できません。プランを変更してから、もう一度接続してください。",
  "error.connector.protonPassPlanMissing":
    "ご利用の Proton プランには Proton Pass CLI が含まれていません。Pass Plus を含む Proton プランが必要です。プランを変更してから、もう一度接続してください。",
  "error.connector.protonPassExpired": "Proton Pass へのアクセスが終了しました。もう一度接続してください。",
  "error.connector.protonPassKeyInvalid": "pst_ で始まる Proton Pass のアクセスキーを入力してください。",
  "error.connector.protonPassExtraPassword": "追加パスワードが正しくありません。もう一度入力してください。",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass は追加パスワードを求めていません。",
  "error.connector.protonPassFileUnreadable": "Proton Pass の接続ファイルを読み取れません。",
  "error.connector.protonPassSignInTimeout":
    "Proton へのサインインに時間がかかりすぎました。もう一度接続してください。",
  "error.connector.protonPassSetupFailed":
    "Proton Pass で保管庫 Shared with Pokebots またはそのアクセスキーを作成できませんでした。もう一度接続してください。",
  "error.connector.keeperFailed": "Keeper に接続できませんでした。もう一度接続してください。",
  "error.connector.keeperCliInstallFailed":
    "Keeper Commander をインストールできませんでした。ネットワーク接続を確認してから、もう一度接続してください。",
  "error.connector.keeperPassword": "メールアドレスまたはマスターパスワードが正しくありません。",
  "error.connector.keeperCode": "コードが正しくありません。もう一度入力してください。",
  "error.connector.keeperCodeNotAsked": "Keeper はコードを求めていません。",
  "error.connector.keeperNotApproved":
    "Keeper はまだこのデバイスを承認していません。承認してから「続ける」を選んでください。",
  "error.connector.keeperExpired": "このコンピューター上の Keeper セッションが終了しました。もう一度接続してください。",
  "error.connector.keeperPlan":
    "Keeper の管理者が、このアカウントでの Keeper Commander を許可していません。許可を依頼してから、もう一度接続してください。",
  "error.connector.keeperSso": "SSO でサインインする Keeper アカウントは、まだ接続できません。",
  "error.connector.keeperTwoFactorUnsupported":
    "このアカウントの 2 段階認証の方法では、入力したコードを使えません。Keeper で認証アプリまたはテキストメッセージを追加してから、もう一度接続してください。",
  "error.connector.keeperLocked":
    "Keeper がこのアカウントまたはこのデバイスをロックしました。Keeper を開いてロックを解除してから、もう一度接続してください。",
  "error.connector.keeperThrottled":
    "Keeper から次のサインインまで数分待つよう求められました。後でもう一度接続してください。",
  "error.connector.keeperPersistentLogin":
    "Keeper の管理者が Pokebots に必要な「Stay logged in」をオフにしています。許可を依頼してから、もう一度接続してください。",
  "error.connector.keeperSignInTimeout": "Keeper へのサインインに時間がかかりすぎました。もう一度接続してください。",
  "error.connector.keeperFileUnreadable": "Keeper の接続ファイルを読み取れません。",
  "error.connector.keeperKsmToken":
    "これは Keeper Secrets Manager のワンタイムアクセストークンではありません。このマシン用の新しいトークンを作成して貼り付けてください。",
  "error.connector.keeperKsmTokenRejected":
    "Keeper はワンタイムアクセストークンを受け付けませんでした。トークンは 1 回だけ使え、60 分で期限が切れます。このマシン用の新しいトークンを作成してください。",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager がこのマシンのアクセスを削除しました。Keeper を設定したコンピューターで新しいトークンを作成してください。",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager が応答しません。後でもう一度お試しください。",
  "error.connector.keeperKsmOff":
    "このアカウントでは Keeper Secrets Manager がオンになっていません。Keeper の管理者が Admin Console で Secrets Manager アドオンをオンにします。その後もう一度お試しください。",
  "error.connector.keeperKsmPrivateFolder":
    "保管庫に「{folder}」という名前のプライベートフォルダーがあります。名前を変更してからもう一度お試しください。Pokebots はこの名前の共有フォルダーを作成します。",
  "error.connector.keeperAccountNeeded": "先にこのコンピューターで自分のアカウントで Keeper にサインインしてください。",
} as const satisfies PartialTranslation<typeof source>;
