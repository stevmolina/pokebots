import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "В этой сборке Pokebots нет GitHub App.",
  "error.connector.githubDenied": "Вход через GitHub отклонён.",
  "error.connector.githubCodeExpired": "Срок действия кода GitHub истёк. Подключите GitHub заново.",
  "error.connector.githubDeviceFlowDisabled": "GitHub App не разрешает вход с устройства.",
  "error.connector.githubClientUnknown": "GitHub не знает Client ID этого GitHub App.",
  "error.connector.githubUnexpected": "GitHub прислал неожиданный ответ: {detail}",
  "error.connector.githubUnreachable": "Pokebots не может связаться с GitHub: {detail}",
  "error.connector.githubExpired": "Подключение к GitHub истекло. Подключите GitHub заново.",
  "error.connector.githubFileUnreadable": "Файл подключения GitHub не читается.",
  "error.connector.githubFileTooLarge": "Файл подключения GitHub слишком большой.",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer не подключён. Попросите владельца сервера или администратора войти в Pokebots или добавить ключ API в разделе «Настройки сервера > Облачные компьютеры».",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer не подключён. Войдите в Pokebots или добавьте ключ API в разделе «Настройки сервера» > «Облачные компьютеры».",
  "error.connector.onePasswordCliMissing":
    "Pokebots не находит CLI 1Password. Установите его и включите интеграцию в приложении 1Password либо используйте токен сервисного аккаунта.",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots не смог установить CLI 1Password. Проверьте подключение к интернету и повторите попытку.",
  "error.connector.onePasswordCliSignedOut":
    "В CLI 1Password не выполнен вход. Включите его интеграцию в приложении 1Password и подключитесь снова.",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots не может связаться с приложением 1Password. Откройте 1Password и разблокируйте его. В разделе «Настройки» > «Разработчик» проверьте, что параметр «Integrate with 1Password CLI» включён. Затем повторите попытку.",
  "error.connector.onePasswordCliFailed": "CLI 1Password завершился с ошибкой: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Ваш аккаунт 1Password не позволяет вам создать общее хранилище или сервисный аккаунт. Попросите владельца или администратора аккаунта дать это разрешение или выдать токен сервисного аккаунта, затем нажмите «Использовать токен».",
  "error.connector.onePasswordUnexpected": "1Password прислал неожиданный ответ: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password не принял токен сервисного аккаунта.",
  "error.connector.onePasswordUnreachable":
    "Pokebots не смог подключиться к 1Password. Проверьте подключение к интернету и повторите попытку.",
  "error.connector.onePasswordRateLimited":
    "1Password получил слишком много запросов. Подождите несколько минут и повторите попытку.",
  "error.connector.onePasswordNoVault":
    "Сервисный аккаунт не может читать ни одно хранилище. Дайте ему доступ к хранилищу и повторите попытку.",
  "error.connector.onePasswordFileUnreadable": "Файл подключения 1Password не читается.",
  "error.connector.onePasswordFileTooLarge": "Файл подключения 1Password слишком большой.",
  "error.connector.onePasswordMachineNeedsConnection": "Сначала подключите 1Password на этом компьютере.",
  "error.connector.onePasswordMachineChooseAccount":
    "1Password CLI вошёл в несколько аккаунтов. Отключите 1Password на этом компьютере, подключите его снова через CLI и выберите аккаунт.",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots не может связаться с сервером. Убедитесь, что он в сети, и повторите попытку.",
  "error.connector.onePasswordMachineNotConnected": "Сервер не подключился к 1Password.",
  "error.connector.bitwardenFailed":
    "Не удалось прочитать Bitwarden. Установите CLI bw, войдите, разблокируйте его и создайте одну папку с именем Shared with Pokebots. Подключитесь с новым ключом сессии.",
  "error.connector.bitwardenCliMissing":
    "Pokebots не находит Bitwarden CLI. Установите bw, проверьте, что он работает в новом терминале, и подключитесь снова.",
  "error.connector.bitwardenFolderMissing":
    "В Bitwarden должна быть ровно одна папка с именем Shared with Pokebots. Создайте её или удалите лишнюю, затем подключитесь снова.",
  "error.connector.bitwardenHostInput":
    "Введите адрес сервера HTTPS, client_id и client_secret ключа API и мастер-пароль.",
  "error.connector.bitwardenHostFailed":
    "Не удалось открыть Bitwarden на этом сервере. Проверьте адрес сервера, ключ API и мастер-пароль и убедитесь, что одна папка называется Shared with Pokebots. Затем подключитесь снова.",
  "error.connector.bitwardenCliInstallFailed":
    "Не удалось установить Bitwarden CLI на этом сервере. Проверьте его сетевое подключение и подключитесь снова.",
  "error.connector.bitwardenFileUnreadable": "Файл подключения Bitwarden не читается.",
  "error.connector.passwordManagerUnknown": "Pokebots не знает этот менеджер паролей.",
  "error.connector.passwordManagerMethod": "Этот менеджер паролей нельзя подключить таким способом.",
  "error.connector.passwordManagerNoSignIn": "Страница входа не открыта. Подключитесь снова.",
  "error.connector.protonPassFailed": "Не удалось подключить Proton Pass. Подключитесь снова.",
  "error.connector.protonPassCliInstallFailed":
    "Не удалось установить Proton Pass CLI. Проверьте сетевое подключение и подключитесь снова.",
  "error.connector.protonPassPlan":
    "Ваш тариф Proton не разрешает Proton Pass CLI. Смените тариф и подключитесь снова.",
  "error.connector.protonPassPlanMissing":
    "Ваш тариф Proton не включает Proton Pass CLI. Нужен тариф Proton, который включает Pass Plus. Смените тариф и подключитесь снова.",
  "error.connector.protonPassExpired": "Доступ к Proton Pass закончился. Подключитесь снова.",
  "error.connector.protonPassKeyInvalid": "Введите ключ доступа Proton Pass, который начинается с pst_.",
  "error.connector.protonPassExtraPassword": "Дополнительный пароль неверен. Введите его снова.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass не запрашивал дополнительный пароль.",
  "error.connector.protonPassFileUnreadable": "Не удалось прочитать файл подключения Proton Pass.",
  "error.connector.protonPassSignInTimeout": "Вход в Proton занял слишком много времени. Подключитесь снова.",
  "error.connector.protonPassSetupFailed":
    "Не удалось создать в Proton Pass хранилище Shared with Pokebots или его ключ доступа. Подключитесь снова.",
  "error.connector.keeperFailed": "Не удалось подключить Keeper. Подключитесь снова.",
  "error.connector.keeperCliInstallFailed":
    "Не удалось установить Keeper Commander. Проверьте сетевое подключение и подключитесь снова.",
  "error.connector.keeperPassword": "Электронная почта или мастер-пароль неверны.",
  "error.connector.keeperCode": "Код неверен. Введите его снова.",
  "error.connector.keeperCodeNotAsked": "Keeper не запрашивал код.",
  "error.connector.keeperNotApproved":
    "Keeper ещё не подтвердил это устройство. Подтвердите его и нажмите «Продолжить».",
  "error.connector.keeperExpired": "Сеанс Keeper на этом компьютере завершён. Подключитесь снова.",
  "error.connector.keeperPlan":
    "Администратор Keeper не разрешает Keeper Commander для этой учётной записи. Попросите его разрешить и подключитесь снова.",
  "error.connector.keeperSso": "Учётные записи Keeper со входом через SSO пока нельзя подключить.",
  "error.connector.keeperTwoFactorUnsupported":
    "Двухэтапный метод этой учётной записи не принимает введённый код. Добавьте в Keeper приложение-аутентификатор или SMS и подключитесь снова.",
  "error.connector.keeperLocked":
    "Keeper заблокировал эту учётную запись или это устройство. Откройте Keeper, чтобы разблокировать, и подключитесь снова.",
  "error.connector.keeperThrottled":
    "Keeper просит подождать несколько минут перед следующим входом. Подключитесь позже.",
  "error.connector.keeperPersistentLogin":
    "Администратор Keeper отключил «Stay logged in», которое нужно Pokebots. Попросите его разрешить эту функцию, затем подключитесь снова.",
  "error.connector.keeperSignInTimeout": "Вход в Keeper занял слишком много времени. Подключитесь снова.",
  "error.connector.keeperFileUnreadable": "Не удалось прочитать файл подключения Keeper.",
  "error.connector.keeperKsmToken":
    "Это не одноразовый токен доступа Keeper Secrets Manager. Создайте новый токен для этого устройства и вставьте его.",
  "error.connector.keeperKsmTokenRejected":
    "Keeper не принял одноразовый токен доступа. Токен работает один раз и истекает через 60 минут. Создайте новый токен для этого устройства.",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager удалил доступ этого устройства. Создайте для него новый токен на компьютере, который настроил Keeper.",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager не отвечает. Повторите попытку позже.",
  "error.connector.keeperKsmOff":
    "Keeper Secrets Manager не включён для этой учётной записи. Администратор Keeper включает дополнение Secrets Manager в Admin Console. Затем повторите попытку.",
  "error.connector.keeperKsmPrivateFolder":
    "В вашем хранилище есть личная папка «{folder}». Переименуйте её и повторите попытку: Pokebots создаёт общую папку с этим именем.",
  "error.connector.keeperAccountNeeded": "Сначала войдите в Keeper со своей учётной записью на этом компьютере.",
} as const satisfies PartialTranslation<typeof source>;
