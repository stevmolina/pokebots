import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.registered": "Este Pokebots foi registrado para acesso por WebRTC.",
  "status.host.keyRotated": "Chave do servidor alterada. Os dispositivos pareados continuam pareados.",
  "status.host.identityUpdated": "Identidade do servidor atualizada.",
  "status.host.starting": "Iniciando o computador anfitrião WebRTC…",
  "status.host.ready": "Este Pokebots está pronto para conexões WebRTC.",
  "status.host.signalLost":
    "Outros dispositivos não conseguem acessar este Pokebots agora. Ele está se conectando novamente.",
  "status.host.stopping": "Tornando este Pokebots privado…",
  "status.host.private": "Este Pokebots é privado.",
  "status.host.removed": "Este Pokebots foi removido da sua conta. Publique-o novamente para compartilhá-lo.",
  "status.host.bridgeRoomNotice": "Um canal que servidores Pokebots compartilham. Cada mensagem indica seu servidor.",
  "status.host.bridgeJoinedNote": "{person} adicionou #{channel} em {server}.",
  "status.host.bridgeLeftNote": "{server} saiu desta sala.",
  "status.host.bridgeLinkedNote":
    "{person} vinculou este canal à sala {room}. Agora as mensagens daqui vão para cada servidor da sala.",
  "status.host.bridgeUnlinkedNote": "{person} desvinculou este canal da sala {room}.",
  "status.host.sharedRoomStopped": "Os bots pararam no limite. Envie uma mensagem para que continuem.",
  "status.host.sharedRoomNoToolFree":
    "Ainda não posso responder aqui. O meu proprietário pode mudar isso: em Configurações, abra Provedores e conecte Claude, ChatGPT, DeepSeek ou OpenRouter.",
  "status.host.sharedRoomGuestBusy": "Há muitos pedidos para os bots aqui. Tente novamente mais tarde.",
  "status.host.sharedRoomAskedOwner": "Perguntei ao meu dono.",
  "status.host.sharedRoomOwnerWaiting": "Ainda espero uma resposta do meu dono. Pergunte de novo mais tarde.",
  "status.host.sharedRoomActionStarted": "{agent} trabalha na ação que você aprovou. Só você recebe o resultado.",
  "status.host.sharedRoomActionFailed": "{agent} não terminou a ação que você aprovou. A sessão mostra o motivo.",
  "status.host.sharedRoomActionNotStarted":
    "{agent} não iniciou a ação que você aprovou. Ele pode ter sessões abertas demais ou não está mais nesta sala.",
  "status.host.sharedRoomActionKept":
    "{agent} terminou a ação que você aprovou, mas não pode responder nesta sala agora. O resultado está na sessão dele.",
  "status.host.sharedRoomUnreadable": "Não consegui responder a isso. Pergunte de novo de outra forma.",
  "status.host.sharedRoomFileUnavailable": "Arquivo indisponível: {name}",
  "status.host.sharedRoomJoined": "{person} entrou na sala.",
  "status.host.sharedRoomLeft": "{person} saiu da sala.",
  "status.host.sharedRoomMemberRemoved": "{person} foi removido da sala.",
  "status.host.sharedRoomRenamed": "A sala agora se chama {name}.",
  "status.host.sharedRoomNewOwner": "{person} agora é o proprietário da sala.",
} as const satisfies PartialTranslation<typeof source>;
