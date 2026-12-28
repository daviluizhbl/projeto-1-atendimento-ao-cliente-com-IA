// A demonstração não chama modelo de IA nenhum: quem lê as mensagens é `reader.ts`.

const refuse = (): never => {
  throw new Error("A demonstração não chama modelos de IA.");
};
export const createAnthropicProvider = refuse;
export const createOpenAiProvider = refuse;
