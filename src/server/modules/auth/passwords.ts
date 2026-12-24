import { hash, verify } from "@node-rs/argon2";

// Mínimo recomendado pela OWASP para Argon2id, o algoritmo padrão da biblioteca.
const ARGON2_COST = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string): Promise<string> => hash(password, ARGON2_COST);

let decoyHash: Promise<string> | undefined;

/**
 * Sem hash (e-mail desconhecido), compara com um hash qualquer e devolve falso. Sem esse
 * trabalho extra, a resposta mais rápida revelaria quais e-mails têm conta.
 */
export async function passwordMatches(
  password: string,
  passwordHash: string | undefined,
): Promise<boolean> {
  decoyHash ??= hashPassword("nenhuma-conta-usa-esta-senha");
  const matches = await verify(passwordHash ?? (await decoyHash), password);
  return matches && passwordHash !== undefined;
}
