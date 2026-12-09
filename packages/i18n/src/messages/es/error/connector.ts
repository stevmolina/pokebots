import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "Esta versión de Pokebots no tiene una GitHub App.",
  "error.connector.githubDenied": "Se rechazó el inicio de sesión de GitHub.",
  "error.connector.githubCodeExpired": "El código de GitHub caducó. Conecta GitHub de nuevo.",
  "error.connector.githubDeviceFlowDisabled": "La GitHub App no permite iniciar sesión desde un dispositivo.",
  "error.connector.githubClientUnknown": "GitHub no reconoce el Client ID de esta GitHub App.",
  "error.connector.githubUnexpected": "GitHub envió una respuesta inesperada: {detail}",
  "error.connector.githubUnreachable": "Pokebots no puede acceder a GitHub: {detail}",
  "error.connector.githubExpired": "La conexión con GitHub caducó. Conecta GitHub de nuevo.",
  "error.connector.githubFileUnreadable": "El archivo de conexión de GitHub no se puede leer.",
  "error.connector.githubFileTooLarge": "El archivo de conexión de GitHub es demasiado grande.",
  "error.connector.agentComputerMemberSignInNeeded":
    "Agent Computer no está conectado. Pide al propietario del servidor o a un administrador que inicie sesión en Pokebots o añada una clave de API en Ajustes del servidor > Ordenadores en la nube.",
  "error.connector.agentComputerSignInNeeded":
    "Agent Computer no está conectado. Inicia sesión en Pokebots o añade una clave de API en Ajustes del servidor > Ordenadores en la nube.",
  "error.connector.onePasswordCliMissing":
    "Pokebots no encuentra la CLI de 1Password. Instálala y activa su integración en la aplicación 1Password, o usa un token de cuenta de servicio.",
  "error.connector.onePasswordCliInstallFailed":
    "Pokebots no pudo instalar la CLI de 1Password. Comprueba la conexión a Internet e inténtalo de nuevo.",
  "error.connector.onePasswordCliSignedOut":
    "La CLI de 1Password no tiene una sesión iniciada. Activa su integración en la aplicación 1Password y vuelve a conectar.",
  "error.connector.onePasswordAppUnreachable":
    "Pokebots no puede comunicarse con la aplicación de 1Password. Abre 1Password y desbloquéalo. En Ajustes > Desarrollador, comprueba que «Integrar con la CLI de 1Password» está activado. Luego vuelve a intentarlo.",
  "error.connector.onePasswordCliFailed": "La CLI de 1Password falló: {detail}",
  "error.connector.onePasswordCliForbidden":
    "Tu cuenta de 1Password no te permite crear la bóveda compartida ni una cuenta de servicio. Pide este permiso a un propietario o administrador de la cuenta, o pídele un token de cuenta de servicio y haz clic en «Usar token».",
  "error.connector.onePasswordUnexpected": "1Password envió una respuesta inesperada: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password no aceptó el token de cuenta de servicio.",
  "error.connector.onePasswordUnreachable":
    "Pokebots no pudo conectarse a 1Password. Comprueba la conexión a Internet e inténtalo de nuevo.",
  "error.connector.onePasswordRateLimited":
    "1Password recibió demasiadas solicitudes. Espera unos minutos e inténtalo de nuevo.",
  "error.connector.onePasswordNoVault":
    "La cuenta de servicio no puede leer ninguna bóveda. Dale acceso a una bóveda e inténtalo de nuevo.",
  "error.connector.onePasswordFileUnreadable": "El archivo de conexión de 1Password no se puede leer.",
  "error.connector.onePasswordFileTooLarge": "El archivo de conexión de 1Password es demasiado grande.",
  "error.connector.onePasswordMachineNeedsConnection": "Primero conecta 1Password en este equipo.",
  "error.connector.onePasswordMachineChooseAccount":
    "La CLI de 1Password tiene sesión iniciada en más de una cuenta. Desconecta 1Password en este equipo, vuelve a conectarlo con la CLI y elige una cuenta.",
  "error.connector.onePasswordMachineUnreachable":
    "Pokebots no puede conectar con el servidor. Asegúrate de que esté en línea y vuelve a intentarlo.",
  "error.connector.onePasswordMachineNotConnected": "El servidor no se conectó a 1Password.",
  "error.connector.bitwardenFailed":
    "No se pudo leer Bitwarden. Instala la CLI bw, inicia sesión, desbloquéala y crea una carpeta llamada Shared with Pokebots. Conecta con una nueva clave de sesión.",
  "error.connector.bitwardenCliMissing":
    "Pokebots no encuentra la CLI de Bitwarden. Instala bw, comprueba que funciona en una terminal nueva y vuelve a conectar.",
  "error.connector.bitwardenFolderMissing":
    "Bitwarden debe tener exactamente una carpeta llamada Shared with Pokebots. Créala o elimina la carpeta adicional y vuelve a conectar.",
  "error.connector.bitwardenHostInput":
    "Introduce una dirección de servidor HTTPS, el client_id y el client_secret de la clave de API y la contraseña maestra.",
  "error.connector.bitwardenHostFailed":
    "No se pudo abrir Bitwarden en este servidor. Comprueba la dirección del servidor, la clave de API y la contraseña maestra, y asegúrate de que una carpeta se llama Shared with Pokebots. Después, conecta de nuevo.",
  "error.connector.bitwardenCliInstallFailed":
    "No se pudo instalar la CLI de Bitwarden en este servidor. Comprueba su conexión de red y conecta de nuevo.",
  "error.connector.bitwardenFileUnreadable": "El archivo de conexión de Bitwarden no se puede leer.",
  "error.connector.passwordManagerUnknown": "Pokebots no conoce este gestor de contraseñas.",
  "error.connector.passwordManagerMethod": "Este gestor de contraseñas no se puede conectar de esta forma.",
  "error.connector.passwordManagerNoSignIn": "No hay ninguna página de inicio de sesión abierta. Vuelve a conectar.",
  "error.connector.protonPassFailed": "No se pudo conectar Proton Pass. Vuelve a conectar.",
  "error.connector.protonPassCliInstallFailed":
    "No se pudo instalar la CLI de Proton Pass. Comprueba la conexión de red y vuelve a conectar.",
  "error.connector.protonPassPlan":
    "Tu plan de Proton no permite la CLI de Proton Pass. Cambia el plan y vuelve a conectar.",
  "error.connector.protonPassPlanMissing":
    "Tu plan de Proton no incluye la CLI de Proton Pass. Necesita un plan de Proton que incluya Pass Plus. Cambia el plan y vuelve a conectar.",
  "error.connector.protonPassExpired": "El acceso a Proton Pass ha terminado. Vuelve a conectar.",
  "error.connector.protonPassKeyInvalid": "Introduce una clave de acceso de Proton Pass que empiece por pst_.",
  "error.connector.protonPassExtraPassword": "La contraseña adicional no es correcta. Introdúcela de nuevo.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass no ha pedido una contraseña adicional.",
  "error.connector.protonPassFileUnreadable": "El archivo de conexión de Proton Pass no se puede leer.",
  "error.connector.protonPassSignInTimeout": "El inicio de sesión de Proton tardó demasiado. Vuelve a conectar.",
  "error.connector.protonPassSetupFailed":
    "No se pudo crear la bóveda Shared with Pokebots ni su clave de acceso en Proton Pass. Vuelve a conectar.",
  "error.connector.keeperFailed": "No se pudo conectar Keeper. Vuelve a conectar.",
  "error.connector.keeperCliInstallFailed":
    "No se pudo instalar Keeper Commander. Comprueba la conexión de red y vuelve a conectar.",
  "error.connector.keeperPassword": "El correo electrónico o la contraseña maestra no son correctos.",
  "error.connector.keeperCode": "El código no es correcto. Introdúcelo de nuevo.",
  "error.connector.keeperCodeNotAsked": "Keeper no ha pedido un código.",
  "error.connector.keeperNotApproved": "Keeper aún no ha aprobado este dispositivo. Apruébalo y selecciona Continuar.",
  "error.connector.keeperExpired": "La sesión de Keeper en este equipo ha terminado. Vuelve a conectar.",
  "error.connector.keeperPlan":
    "Tu administrador de Keeper no permite Keeper Commander para esta cuenta. Pídele que lo permita y vuelve a conectar.",
  "error.connector.keeperSso": "Las cuentas de Keeper que inician sesión con SSO aún no se pueden conectar.",
  "error.connector.keeperTwoFactorUnsupported":
    "El método de dos pasos de esta cuenta no admite un código escrito. Añade una app de autenticación o mensajes de texto en Keeper y vuelve a conectar.",
  "error.connector.keeperLocked":
    "Keeper bloqueó esta cuenta o este dispositivo. Abre Keeper para desbloquearlo y vuelve a conectar.",
  "error.connector.keeperThrottled":
    "Keeper pide esperar unos minutos antes del próximo inicio de sesión. Vuelve a conectar más tarde.",
  "error.connector.keeperPersistentLogin":
    'Tu administrador de Keeper desactivó "Stay logged in", que Pokebots necesita. Pídele que lo permita y vuelve a conectar.',
  "error.connector.keeperSignInTimeout": "El inicio de sesión en Keeper tardó demasiado. Vuelve a conectar.",
  "error.connector.keeperFileUnreadable": "El archivo de conexión de Keeper no se puede leer.",
  "error.connector.keeperKsmToken":
    "Esto no es un token de acceso de un solo uso de Keeper Secrets Manager. Crea un token nuevo para esta máquina y pégalo.",
  "error.connector.keeperKsmTokenRejected":
    "Keeper no aceptó el token de acceso de un solo uso. Un token sirve una vez y caduca a los 60 minutos. Crea un token nuevo para esta máquina.",
  "error.connector.keeperKsmRevoked":
    "Keeper Secrets Manager quitó el acceso de esta máquina. Crea un token nuevo para ella en el equipo que configuró Keeper.",
  "error.connector.keeperKsmFailed": "Keeper Secrets Manager no respondió. Vuelve a intentarlo más tarde.",
  "error.connector.keeperKsmOff":
    "Keeper Secrets Manager no está activo en esta cuenta. Un administrador de Keeper activa el complemento Secrets Manager en la Admin Console. Después vuelve a intentarlo.",
  "error.connector.keeperKsmPrivateFolder":
    "Tu bóveda tiene una carpeta privada llamada “{folder}”. Cámbiale el nombre y vuelve a intentarlo: Pokebots crea una carpeta compartida con ese nombre.",
  "error.connector.keeperAccountNeeded": "Primero inicia sesión en Keeper con tu cuenta en este equipo.",
} as const satisfies PartialTranslation<typeof source>;
