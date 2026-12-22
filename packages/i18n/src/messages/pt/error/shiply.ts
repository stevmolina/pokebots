import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "Um chat de outro app não pode usar dispositivos.",
  "error.shiply.agentNotLinked":
    "A pessoa que pediu não tem uma conta Shiply vinculada. Ela pode vincular uma em Dispositivos.",
  "error.shiply.agentSeveralPeople":
    "Várias pessoas pediram nesta vez, então o agente não pode usar uma conta Shiply. Uma só pessoa deve enviar o pedido.",
  "error.shiply.badAnswer": "O Shiply enviou uma resposta que este app não consegue ler.",
  "error.shiply.codeExpired": "O código de vinculação expirou. Inicie a vinculação novamente.",
  "error.shiply.costChanged": "O custo do dispositivo mudou. Leia de novo antes de aprovar.",
  "error.shiply.failed": "A operação do Shiply falhou.",
  "error.shiply.linkDenied": "A vinculação foi recusada na página do Shiply.",
  "error.shiply.linkExpired": "A vinculação com o Shiply terminou. Vincule sua conta novamente.",
  "error.shiply.linkFailed": "Não foi possível salvar a vinculação com o Shiply neste computador.",
  "error.shiply.linkRevoked": "Esta vinculação foi removida no Shiply. Vincule sua conta novamente.",
  "error.shiply.notLinked": "Nenhuma conta Shiply está vinculada.",
  "error.shiply.offerOff": "Este computador não oferece seus dispositivos. Ative isso em Dispositivos.",
  "error.shiply.offerUnsupported": "Este computador não tem simuladores para oferecer.",
  "error.shiply.offline": "Não é possível acessar o Shiply. Tente mais tarde.",
  "error.shiply.ownerOnly": "Somente o proprietário deste computador pode oferecer os dispositivos dele.",
  "error.shiply.refused": "O Shiply recusou a solicitação ({code}).",
  "error.shiply.replayNotReady": "A gravação não está pronta.",
  "error.shiply.requestEnded": "Esta solicitação de aprovação terminou. Inicie o dispositivo novamente.",
  "error.shiply.requestNotFound": "Esta solicitação de aprovação não foi encontrada.",
  "error.shiply.unavailable": "O Shiply não está disponível neste servidor.",
} as const satisfies PartialTranslation<typeof source>;
