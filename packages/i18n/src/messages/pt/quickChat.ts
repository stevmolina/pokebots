import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/quickChat";

export const messages = {
  "quickChat.label": "Chat rápido",
  "quickChat.agent.switch": "Trocar de agente. Agora: {name}",
  "quickChat.agent.search": "Pesquisar agentes",
  "quickChat.agent.noMatch": "Nenhum agente chamado “{query}”",
  "quickChat.agent.none": "Este servidor ainda não tem agentes",
  "quickChat.agent.nonePlaceholder": "Escreva ao seu agente",
  "quickChat.openInApp": "Abrir no Pokebots",
  "quickChat.point.start": "Apontar e conversar",
  "quickChat.point.stop": "Parar de apontar",
  "quickChat.picks.label": "Escolhido da sua tela",
  "quickChat.picks.remove": "Remover {name}",
  "quickChat.picks.region": "Parte da tela",
  "quickChat.picks.pending": "Capturando a imagem…",
  "quickChat.picks.sendsWith": "Vai com a sua mensagem: {parts}",
  "quickChat.picks.picture": "uma imagem desta parte",
  "quickChat.picks.appName": "o nome do app",
  "quickChat.picks.windowTitle": "o título da janela",
  "quickChat.picks.page": "o título e o endereço da página",
  "quickChat.picks.selectedText": "o texto selecionado",
  "quickChat.pickError.failed": "Não foi possível escolher da sua tela. Tente novamente.",
  "quickChat.pickError.limit": {
    one: "Você pode escolher {count} parte da sua tela.",
    many: "Você pode escolher até {count} de partes da sua tela.",
    other: "Você pode escolher até {count} partes da sua tela.",
  },
  "quickChat.sendFailed": "Sua mensagem para {name} não foi enviada.",
  "quickChat.permission.screen": "O Pokebots precisa da Gravação de Tela para capturar o que você escolhe.",
  "quickChat.permission.accessibility":
    "Ative a Acessibilidade para escolher um botão, uma imagem ou um texto. Sem ela, você escolhe janelas inteiras.",
  "quickChat.permission.restart": "Se ainda não funcionar depois de ativar, reinicie o Pokebots.",
  "quickChat.permission.open": "Abrir Ajustes do Sistema",
} as const satisfies PartialTranslation<typeof source>;
