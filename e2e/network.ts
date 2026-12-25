import { randomBytes } from "node:crypto";

const group = (): string => randomBytes(2).toString("hex");

/** O cabeçalho de quem chega de outra rede: os limites por endereço não somam entre os testes. */
export const newAddress = () => ({ "x-forwarded-for": `2001:db8:${group()}:${group()}::1` });
