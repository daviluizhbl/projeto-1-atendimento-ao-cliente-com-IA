// A demonstração não manda mensagem a ninguém: a conversa aparece na página.

export const createCloudProvider = (): never => {
  throw new Error("A demonstração não envia mensagens.");
};
