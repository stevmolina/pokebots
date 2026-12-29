import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/auth";

export const messages = {
  "error.auth.serviceUnavailable":
    "Pokebots no pudo acceder al servicio de cuentas. Comprueba que la API esté en funcionamiento e inténtalo de nuevo.",
  "error.auth.networkBlocked":
    "Un cortafuegos o proxy de esta red impidió que Pokebots accediera a {host}. Pide al administrador de la red que permita {host} e inténtalo de nuevo.",
  "error.auth.signInFirst": "Primero inicia sesión en Pokebots.",
  "error.auth.signInRequired": "Es necesario iniciar sesión.",
  "error.auth.chatColorUnavailable":
    "El servicio de cuentas todavía no admite colores de chat. Inténtalo de nuevo más tarde.",
  "error.auth.accountChangedDuringRegister":
    "La cuenta con sesión iniciada cambió mientras se registraba este servidor.",
  "error.auth.hostCredentialUnavailable":
    "La credencial del host remoto no está disponible. Registra el host de nuevo.",
  "error.auth.codeNotVerified": "No se pudo verificar el código de inicio de sesión.",
  "error.auth.serviceError": "El servicio de cuentas devolvió un error.",
  "error.auth.serviceUnreachable":
    "Pokebots no pudo acceder al servicio de cuentas. Comprueba tu conexión e inténtalo de nuevo.",
  "error.auth.serviceTimeout": "El servicio de cuentas no respondió a tiempo. Inténtalo de nuevo.",
  "error.auth.serviceStatus": "El servicio de cuentas devolvió un error ({status}). Inténtalo de nuevo más tarde.",
  "error.auth.invalidHostedServer": "El servicio de cuentas devolvió un servidor alojado no válido.",
  "error.auth.invalidServerClaim": "El servicio de cuentas devolvió un código de servidor no válido.",
  "error.auth.codeNotSent": "Pokebots no pudo enviar el código de inicio de sesión.",
  "error.auth.deliveryTimeout":
    "Pokebots no pudo confirmar la entrega a tiempo. El código aún puede llegar; comprueba la entrega antes de enviarlo de nuevo.",
  "error.auth.deliveryInterrupted":
    "La conexión terminó antes de que Pokebots confirmara la entrega. Comprueba la entrega para evitar enviar otro código.",
  "error.auth.deliveryUnknown":
    "Pokebots no pudo confirmar si se envió el código de inicio de sesión. Comprueba la entrega antes de enviarlo de nuevo.",
  "error.auth.workosSignInFailed": "No se completó el inicio de sesión. Inténtalo de nuevo.",
  "error.auth.workosSignInCancelled": "Se canceló el inicio de sesión.",
  "error.auth.workosSignInTimeout": "Se agotó el tiempo. Abre otra vez la página de inicio de sesión.",
  "error.auth.workosSignInRefused": "Se denegó el acceso.",
  "error.auth.workosSignInUnavailable": "El inicio de sesión no está disponible.",
  "error.auth.workosSignInEmailMissing": "No se recibió un correo verificado.",
  "error.auth.workosSignInProviderRejected": "No se pudo iniciar sesión. Inténtalo de nuevo.",
  "error.auth.workosSignInTokenInvalid": "Pokebots no pudo verificar el inicio de sesión.",
  "error.auth.workosSignInProviderUnreachable": "El servicio de acceso no respondió.",
  "error.auth.workosSignInRequired": "Continúa en el navegador para iniciar sesión.",
} as const satisfies PartialTranslation<typeof source>;
