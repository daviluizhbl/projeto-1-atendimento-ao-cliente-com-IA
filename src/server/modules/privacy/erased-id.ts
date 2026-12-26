import { sha256 } from "@/server/platform/crypto";

/**
 * O que fica no lugar do ID que o provedor deu a uma mensagem, quando os dados do cliente são
 * apagados. O da Meta traz o telefone dele codificado. O resumo não o revela, e ainda reconhece o
 * aviso que ela repetir depois: sem isso, a pessoa voltaria ao cadastro sozinha.
 *
 * `erase-customer.ts` faz a mesma conta em SQL, e um teste confere que as duas batem.
 */
export const erasedIdOf = (externalId: string): string => `apagado:${sha256(externalId)}`;
