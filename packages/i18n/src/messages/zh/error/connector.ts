import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  // The built-in GitHub connection: the device flow, the token refresh and the stored file.
  "error.connector.githubUnavailable": "该版本的 Pokebots 不包含 GitHub App。",
  "error.connector.githubDenied": "GitHub 登录被拒绝。",
  "error.connector.githubCodeExpired": "GitHub 验证码已过期，请重新连接 GitHub。",
  "error.connector.githubDeviceFlowDisabled": "该 GitHub App 不允许使用设备码登录。",
  "error.connector.githubClientUnknown": "GitHub 不认识该 GitHub App 的客户端 ID。",
  "error.connector.githubUnexpected": "GitHub 返回了意外的响应：{detail}",
  "error.connector.githubUnreachable": "Pokebots 无法连接 GitHub：{detail}",
  "error.connector.githubExpired": "GitHub 连接已过期，请重新连接 GitHub。",
  "error.connector.githubFileUnreadable": "GitHub 连接文件无法读取。",
  "error.connector.githubFileTooLarge": "GitHub 连接文件过大。",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer 尚未连接。请服务器所有者或管理员登录 Pokebots，或在“服务器设置 > 云电脑”中添加 API 密钥。",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer 未连接。请登录 Pokebots，或在服务器设置 > 云电脑中添加 API 密钥。",
  // The 1Password connection: the CLI that creates the service account, the token and the stored file.
  "error.connector.onePasswordCliMissing":
    "Pokebots 找不到 1Password CLI。请安装它并在 1Password 应用中开启集成，或改用服务账号令牌。",
  "error.connector.onePasswordCliInstallFailed": "Pokebots 无法安装 1Password CLI，请检查网络连接后重试。",
  "error.connector.onePasswordCliSignedOut": "1Password CLI 未登录。请在 1Password 应用中开启集成后重新连接。",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots 无法连接到 1Password 应用。请打开 1Password 并解锁。在“设置 > 开发者”中确认已开启“与 1Password CLI 集成”，然后重试。",
  "error.connector.onePasswordCliFailed": "1Password CLI 执行失败：{detail}",
  "error.connector.onePasswordCliForbidden":
    "你的 1Password 账户不允许你创建共享保险库或服务账号。请向账户的所有者或管理员申请此权限，或向他们索取服务账号令牌，然后点击“使用令牌”。",
  "error.connector.onePasswordUnexpected": "1Password 返回了意外的响应：{detail}",
  "error.connector.onePasswordTokenRejected": "1Password 未接受该服务账号令牌。",
  "error.connector.onePasswordUnreachable": "Pokebots 无法连接到 1Password，请检查网络连接后重试。",
  "error.connector.onePasswordRateLimited": "1Password 收到的请求过多，请等待几分钟后重试。",
  "error.connector.onePasswordNoVault": "该服务账号无法读取任何保险库。请授予其保险库访问权限后重试。",
  "error.connector.onePasswordFileUnreadable": "1Password 连接文件无法读取。",
  "error.connector.onePasswordFileTooLarge": "1Password 连接文件过大。",
  "error.connector.onePasswordMachineNeedsConnection": "先在这台电脑上连接 1Password。",
  "error.connector.onePasswordMachineChooseAccount":
    "1Password CLI 登录了多个账户。在这台电脑上断开 1Password，再用 CLI 重新连接并选择一个账户。",
  "error.connector.onePasswordMachineUnreachable": "Pokebots 无法连接到该服务器。确认它在线，然后重试。",
  "error.connector.onePasswordMachineNotConnected": "该服务器没有连接到 1Password。",
  "error.connector.bitwardenFailed":
    "无法读取 Bitwarden。请安装 bw CLI、登录并解锁，然后创建一个名为 Shared with Pokebots 的文件夹，用新的会话密钥连接。",
  "error.connector.bitwardenCliMissing":
    "Pokebots 找不到 Bitwarden CLI。请安装 bw，确认它在新终端中可以运行，然后重新连接。",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden 必须只有一个名为 Shared with Pokebots 的文件夹。请创建它或删除多余的文件夹，然后重新连接。",
  "error.connector.bitwardenHostInput": "请填写 HTTPS 服务器地址、API 密钥的 client_id 和 client_secret，以及主密码。",
  "error.connector.bitwardenHostFailed":
    "无法在该服务器上打开 Bitwarden。请检查服务器地址、API 密钥和主密码，并确认有一个文件夹名为 Shared with Pokebots，然后重新连接。",
  "error.connector.bitwardenCliInstallFailed": "无法在该服务器上安装 Bitwarden CLI。请检查它的网络连接，然后重新连接。",
  "error.connector.bitwardenFileUnreadable": "Bitwarden 连接文件无法读取。",
  "error.connector.passwordManagerUnknown": "Pokebots 不支持此密码管理器。",
  "error.connector.passwordManagerMethod": "此密码管理器不能以这种方式连接。",
  "error.connector.passwordManagerNoSignIn": "没有打开的登录页面。请重新连接。",
  "error.connector.protonPassFailed": "无法连接 Proton Pass。请重新连接。",
  "error.connector.protonPassCliInstallFailed": "无法安装 Proton Pass CLI。请检查网络连接，然后重新连接。",
  "error.connector.protonPassPlan": "你的 Proton 套餐不允许使用 Proton Pass CLI。请更改套餐，然后重新连接。",
  "error.connector.protonPassPlanMissing":
    "你的 Proton 套餐不包含 Proton Pass CLI。需要包含 Pass Plus 的 Proton 套餐。请更改套餐，然后重新连接。",
  "error.connector.protonPassExpired": "Proton Pass 访问已结束。请重新连接。",
  "error.connector.protonPassKeyInvalid": "请输入以 pst_ 开头的 Proton Pass 访问密钥。",
  "error.connector.protonPassExtraPassword": "额外密码不正确。请重新输入。",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass 没有要求额外密码。",
  "error.connector.protonPassFileUnreadable": "无法读取 Proton Pass 连接文件。",
  "error.connector.protonPassSignInTimeout": "Proton 登录用时过长。请重新连接。",
  "error.connector.protonPassSetupFailed":
    "无法在 Proton Pass 中创建保管库 Shared with Pokebots 或其访问密钥。请重新连接。",
  "error.connector.keeperFailed": "无法连接 Keeper。请重新连接。",
  "error.connector.keeperCliInstallFailed": "无法安装 Keeper Commander。请检查网络连接，然后重新连接。",
  "error.connector.keeperPassword": "邮箱或主密码不正确。",
  "error.connector.keeperCode": "验证码不正确。请重新输入。",
  "error.connector.keeperCodeNotAsked": "Keeper 没有要求输入验证码。",
  "error.connector.keeperNotApproved": "Keeper 尚未批准此设备。批准后，选择“继续”。",
  "error.connector.keeperExpired": "这台电脑上的 Keeper 会话已结束。请重新连接。",
  "error.connector.keeperPlan":
    "你的 Keeper 管理员不允许此账户使用 Keeper Commander。请让管理员允许使用，然后重新连接。",
  "error.connector.keeperSso": "使用 SSO 登录的 Keeper 账户暂时无法连接。",
  "error.connector.keeperTwoFactorUnsupported":
    "此账户的两步验证方式无法使用输入的验证码。请在 Keeper 中添加验证器应用或短信，然后重新连接。",
  "error.connector.keeperLocked": "Keeper 已锁定此账户或此设备。请打开 Keeper 解锁，然后重新连接。",
  "error.connector.keeperThrottled": "Keeper 要求在下次登录前等待几分钟。请稍后重新连接。",
  "error.connector.keeperPersistentLogin":
    "你的 Keeper 管理员关闭了 Pokebots 需要的“Stay logged in”。请让管理员允许，然后重新连接。",
  "error.connector.keeperSignInTimeout": "登录 Keeper 用时过长。请重新连接。",
  "error.connector.keeperFileUnreadable": "无法读取 Keeper 连接文件。",
  "error.connector.keeperKsmToken": "这不是 Keeper Secrets Manager 一次性访问令牌。请为这台机器创建新令牌并粘贴。",
  "error.connector.keeperKsmTokenRejected":
    "Keeper 未接受该一次性访问令牌。令牌只能使用一次，60 分钟后过期。请为这台机器创建新令牌。",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager 已移除这台机器的访问权限。请在设置 Keeper 的电脑上为它创建新令牌。",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager 没有响应。请稍后重试。",
  "error.connector.keeperKsmOff":
    "此账户未开启 Keeper Secrets Manager。Keeper 管理员需在 Admin Console 中开启 Secrets Manager 附加组件，然后重试。",
  "error.connector.keeperKsmPrivateFolder":
    "你的保管库中有一个名为“{folder}”的私人文件夹。请重命名后重试：Pokebots 会创建同名的共享文件夹。",
  "error.connector.keeperAccountNeeded": "请先在这台电脑上用你的账户登录 Keeper。",
} as const satisfies PartialTranslation<typeof source>;
