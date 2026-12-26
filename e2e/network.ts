import { randomBytes } from "node:crypto";
import type { Page, Request } from "@playwright/test";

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

/** A página pedida pelo Next para se atualizar, e não por quem navega. */
export const isRefresh = (request: Request): boolean => request.headers()["rsc"] === "1";

/**
 * Espera um pedido acabar. `Response.finished()` não serve: o Chromium 153, que é o do CI, dá por
 * interrompido o que o Next adiantou e leu até o fim, e aí ele nunca responde.
 */
export const waitForEnd = (page: Page, isIt: (request: Request) => boolean): Promise<Request> =>
  Promise.race([
    page.waitForEvent("requestfinished", isIt),
    page.waitForEvent("requestfailed", isIt),
  ]);

/**
 * Uma versão nova entra no ar com a página aberta. A API passa a dizer outra versão, e o pedido de
 * atualização volta em um formato que esta página não entende: aí o Next a troca inteira.
 */
export async function deploy(page: Page): Promise<void> {
  let isOpenPageOld = true;
  await page.route("**/*", async (route) => {
    const request = route.request();
    // Recarregada, a página já é a da versão nova.
    if (request.isNavigationRequest()) isOpenPageOld = false;
    if (!isOpenPageOld) return route.fallback();
    if (isRefresh(request)) {
      return route.fulfill({ status: 200, contentType: "text/html", body: "<html></html>" });
    }
    if (!new URL(request.url()).pathname.startsWith("/api/")) return route.fallback();
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "x-app-version": "a-seguinte" },
    });
  });
}

/** Internet lenta: os pedidos a este endereço só seguem quando o teste os solta. */
export async function hold(
  page: Page,
  url: string,
  isHeld: (request: Request) => boolean = () => true,
): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    if (isHeld(route.request())) await held;
    await route.fallback();
  });
  return release;
}
