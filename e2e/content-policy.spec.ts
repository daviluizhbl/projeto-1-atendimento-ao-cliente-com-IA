import { expect, test, type Page, type Request } from "@playwright/test";
import { createBookableBusiness } from "./fixtures";
import { hold, isRefresh } from "./network";
import { signIn } from "./sign-in";
import { watchErrors } from "./watch-errors";

// A política de conteúdo (src/proxy.ts) é a última barreira: se um dia alguém conseguir enfiar
// código em uma página, ele não roda. E quem usa o sistema não pode sentir que ela existe.

/** Entrega o login como se alguém tivesse conseguido escrever no HTML dele. */
async function openTampered(page: Page, { withPolicy }: { withPolicy: boolean }): Promise<void> {
  await page.route("**/login", async (route) => {
    const response = await route.fetch();
    const { "content-security-policy": policy = "", ...headers } = response.headers();
    await route.fulfill({
      body: (await response.text()).replace(
        "<body>",
        "<body><script>window.invaded = ['script']</script>",
      ),
      headers: withPolicy ? { ...headers, "content-security-policy": policy } : headers,
    });
  });
  await page.goto("/login");
}

/** O caminho mais comum de uma invasão: um texto que alguém escreveu vira HTML. */
const writeTrap = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    const box = document.body.appendChild(document.createElement("div"));
    const failed = new Promise((resolve) => box.addEventListener("error", resolve, true));
    box.innerHTML = `<img src="/nao-existe" onerror="(window.invaded ??= []).push('imagem')">`;
    await failed;
  });

const invaded = (page: Page): Promise<unknown> =>
  page.evaluate(() => (window as { invaded?: unknown }).invaded);

test("código que alguém enfiou na página não roda, e o resto dela funciona", async ({ page }) => {
  // Sem a política, a mesma página é invadida: é o que mostra que a armadilha é de verdade.
  await openTampered(page, { withPolicy: false });
  await writeTrap(page);
  expect(await invaded(page)).toEqual(["script", "imagem"]);

  await page.unrouteAll();
  await openTampered(page, { withPolicy: true });
  await writeTrap(page);
  expect(await invaded(page)).toBeUndefined();

  const { owner } = await createBookableBusiness();
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
});

/** O pedido dos dados da tela em que a pessoa tocou, e não o que o Next adianta em silêncio. */
const isScreenChange = (request: Request): boolean =>
  isRefresh(request) && request.headers()["next-router-prefetch"] === undefined;

test("a tela seguinte aparece na hora, mesmo com o servidor lento, e nada é barrado", async ({
  page,
}) => {
  const takeErrors = watchErrors(page);
  const business = await createBookableBusiness();
  const prepared = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/painel/agenda" &&
      response.request().headers()["next-router-prefetch"] === "3",
  );
  await signIn(page, business.owner);
  await expect(page.getByRole("heading", { name: "Agenda de hoje" })).toBeVisible();
  await (await prepared).finished();

  const answer = await hold(page, "**/painel/**", isScreenChange);
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByText("Carregando a agenda…")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Agenda de hoje" })).toBeHidden();
  answer();
  await expect(page.getByRole("region", { name: "Quadro da agenda" })).toBeVisible();

  for (const name of ["Atendimentos", "Clientes", "Hoje"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/^Carregando/)).toHaveCount(0);
  }
  expect(takeErrors()).toEqual([]);
});
