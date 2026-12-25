/** O que o robô diz enquanto o negócio não escreve o texto dele. */
export const defaultMessages = (businessName: string, assistantName: string) => ({
  greetingMessage: `Olá! Aqui é o atendimento automático de ${businessName}. Meu nome é ${assistantName}.`,
  handoffMessage: "Vou chamar alguém da equipe para continuar por aqui.",
  fallbackMessage: "Desculpe, não entendi.",
});
