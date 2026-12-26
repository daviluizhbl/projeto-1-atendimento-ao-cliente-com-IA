import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Route } from "@playwright/test";
import { DEMO_LOGINS, DEMO_PASSWORD } from "../prisma/seed";
import { signIn } from "./sign-in";

const WRONG_CREDENTIALS = "E-mail ou senha incorretos.";
/** Sem cadastro e nunca repetido: errar com ele não esbarra no limite de tentativas. */
const unknownEmail = () => `${randomUUID()}@agendaia.test`;

/** Endereço de cada página pedida ao servidor daqui em diante. */
function watchPageRequests(page: Page): string[] {
  const requested: string[] = [];
  page.on("request", (request) => {
    const { pathname, search } = new URL(request.url());
    if (request.isNavigationRequest()) requested.push(pathname + search);
  });
  return requested;
}

test("sem sessão, o painel leva ao login", async ({ page }) => {
  await page.goto("/painel");
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
});

test("cookie inventado leva ao login, sem laço, e dali se entra de novo", async ({
  page,
  context,
}) => {
  await signIn(page, DEMO_LOGINS.admin);
  await expect(page).toHaveURL("/painel");
  const cookies = await context.cookies();
  expect(cookies).toHaveLength(1);
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, value: "inventado" })));

  const requested = watchPageRequests(page);
  await page.goto("/painel");
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
  await page.getByLabel("E-mail").fill(DEMO_LOGINS.admin);
  await page.getByLabel("Senha").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();

  await expect(page.getByRole("heading", { name: "Agenda de hoje" })).toBeVisible();
  expect(requested).toEqual(["/painel", "/login", "/painel"]);
});

test("senha errada mostra o erro, mantém o e-mail e continua no login", async ({ page }) => {
  await signIn(page, DEMO_LOGINS.admin, "senha-errada");

  const password = page.getByLabel("Senha");
  await expect(password).toHaveAccessibleDescription(WRONG_CREDENTIALS);
  await expect(password).toBeFocused();
  await expect(page.getByLabel("E-mail")).toHaveValue(DEMO_LOGINS.admin);
  await expect(page).toHaveURL("/login");
});

test("campos inválidos: cada erro fica ligado ao seu campo", async ({ page }) => {
  await signIn(page, "rafael@", "");

  const email = page.getByLabel("E-mail");
  await expect(email).toHaveAccessibleDescription("Informe um e-mail válido.");
  await expect(email).toBeFocused();
  await expect(page.getByLabel("Senha")).toHaveAccessibleDescription("Informe sua senha.");
});

test("só com o teclado: Enter no e-mail passa para a senha, e na senha entra", async ({ page }) => {
  await page.goto("/login");
  // Antes de o JavaScript assumir a tela, o Enter envia o formulário: é o caso do teste "enviar
  // antes de o JavaScript carregar". O React marca o campo quando assume.
  const isReady = () =>
    page
      .getByLabel("E-mail")
      .evaluate((field) => Object.keys(field).some((key) => key.startsWith("__reactProps")));
  await expect.poll(isReady).toBe(true);
  await page.keyboard.press("Tab");
  await page.keyboard.type(DEMO_LOGINS.owner);
  await page.keyboard.press("Enter");
  const password = page.getByLabel("Senha");
  await expect(password).toBeFocused();
  // Sem erro: o formulário não foi enviado pela metade.
  await expect(password).toHaveAccessibleDescription("");

  await page.keyboard.type(DEMO_PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/painel");
});

test("sem conexão: avisa, não perde o que foi digitado e entra quando ela volta", async ({
  page,
  context,
}) => {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(DEMO_LOGINS.owner);
  await page.getByLabel("Senha").fill(DEMO_PASSWORD);

  await context.setOffline(true);
  const enter = page.getByRole("button", { name: "Entrar" });
  await enter.click();
  await expect(page.getByRole("alert").filter({ hasText: "Confira sua internet" })).toBeVisible();

  await context.setOffline(false);
  await enter.click();
  await expect(page).toHaveURL("/painel");
});

test("tocar várias vezes em Entrar faz um envio só", async ({ page }) => {
  const sent: Route[] = [];
  await page.route("**/api/auth/login", (route) => void sent.push(route));

  await page.goto("/login");
  await page.getByLabel("E-mail").fill(unknownEmail());
  await page.getByLabel("Senha").fill("qualquer-uma");
  await page.getByRole("button", { name: "Entrar" }).dblclick();
  await expect(page.getByRole("button", { name: "Entrando…" })).toBeVisible();
  await page.getByLabel("Senha").press("Enter");

  // Só agora o pedido segue. Um segundo envio na fila sairia assim que este falhasse.
  await sent[0]?.continue();
  await expect(page.getByText(WRONG_CREDENTIALS)).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("enviar antes de o JavaScript carregar não se perde nem expõe a senha", async ({ page }) => {
  let heldScripts = 0;
  let loadScripts!: () => void;
  const submitted = new Promise<void>((resolve) => (loadScripts = resolve));
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    heldScripts += 1;
    await submitted;
    await route.continue();
  });
  const requested = watchPageRequests(page);

  const email = unknownEmail();
  await page.goto("/login", { waitUntil: "commit" });
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill("qualquer-uma");
  await page.getByLabel("Senha").press("Enter");
  expect(heldScripts).toBeGreaterThan(0);
  loadScripts();

  await expect(page.getByText(WRONG_CREDENTIALS)).toBeVisible();
  await expect(page.getByLabel("E-mail")).toHaveValue(email);
  // Entregue ao navegador, o formulário iria para "/login?email=…&password=…".
  expect(requested).toEqual(["/login"]);
});
