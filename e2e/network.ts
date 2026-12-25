import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";

const group = (): string => randomBytes(2).toString("hex");

/** O cabeçalho de quem chega de outra rede: os limites por endereço não somam entre os testes. */
export const newAddress = () => ({ "x-forwarded-for": `2001:db8:${group()}:${group()}::1` });

/** Uma vez só: o servidor atende o pedido, mas a internet cai antes de o navegador saber. */
export const loseAnswer = (page: Page, url: string): Promise<unknown> =>
  page.route(
    url,
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
