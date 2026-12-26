import { expect, test as base, type Page } from "@playwright/test";
import { expectNoBarriers } from "./barriers";
import { createBookableBusiness, hire, linkFromEmail } from "./fixtures";
import { hold, loseAnswer, newAddress } from "./network";
import { signIn } from "./sign-in";

// Quem entra na equipe, e quem esqueceu a senha: ninguém além da própria pessoa a conhece.

const test = base.extend({ extraHTTPHeaders: async ({}, provide) => provide(newAddress()) });

const PASSWORD = "uma frase que so eu sei";
const menu = (page: Page) => page.getByRole("navigation", { name: "Painel" });

test("convite: a pessoa escolhe a própria senha e entra só no que é dela", async ({
  page,
  browser,
}) => {
  const business = await createBookableBusiness();
  const email = `convidada-${business.slug}@agendaia.test`;
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto("/painel/configuracoes/equipe");
  await page.getByRole("button", { name: "Convidar" }).click();
  const dialog = page.getByRole("dialog", { name: "Convidar para a equipe" });
  await expectNoBarriers(page, "Convidar para a equipe");
  await dialog.getByLabel("E-mail").fill(email);
  await dialog.getByLabel("Atende como").selectOption("Rita");
  await dialog.getByRole("button", { name: "Enviar convite" }).click();
  await expect(page.getByText("Convite enviado.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Convites em aberto" })).toContainText(email);
  await expectNoBarriers(page, "Equipe, com convite em aberto");

  // Reenviar quando o e-mail está fora do ar: o recado não pode dizer que saiu.
  await page.route("**/api/team/invites/*/resend", (route) =>
    route.fulfill({ json: { invite: { emailSent: false } } }),
  );
  await page.getByRole("button", { name: `Reenviar convite de ${email}` }).click();
  await expect(page.getByText("O e-mail não saiu de novo. Reenvie daqui a pouco.")).toBeVisible();
  await expect(page.getByText(/^Convite reenviado/)).toHaveCount(0);

  const link = await linkFromEmail("convite", email);
  const context = await browser.newContext({ extraHTTPHeaders: newAddress() });
  const guest = await context.newPage();
  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "Estúdio Aberto convidou você" })).toBeVisible();
  await guest.getByLabel("Seu nome").fill("Rita Alves");
  await guest.getByLabel("Senha", { exact: true }).fill("curta");
  await guest.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(guest.getByLabel("Senha", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expectNoBarriers(guest, "Convite, com a senha recusada");
  await guest.getByLabel("Senha", { exact: true }).fill(PASSWORD);
  await guest.getByRole("button", { name: "Aceitar convite" }).click();

  await guest.waitForURL("/painel");
  await expect(guest.getByRole("heading", { name: "Sua agenda de hoje" })).toBeVisible();
  await expect(menu(guest).getByRole("link")).toHaveText(["Hoje", "Agenda"]);

  // O link fica no histórico do navegador, mas só serve uma vez.
  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "Este convite não vale mais" })).toBeVisible();
  await context.close();

  // Sem acesso: sai de onde estiver.
  await page.reload();
  await page
    .getByRole("list", { name: "Quem entra no painel" })
    .getByRole("button", { name: /Rita Alves/ })
    .click();
  await expectNoBarriers(page, "O acesso de uma pessoa");
  await page.getByLabel("Pode entrar no painel").uncheck();
  await page.getByRole("button", { name: "Salvar acesso" }).click();
  await expect(page.getByText(/^Acesso salvo\./)).toBeVisible();
  const blocked = await browser.newContext({ extraHTTPHeaders: newAddress() });
  const refused = await blocked.newPage();
  await signIn(refused, email, PASSWORD);
  await expect(refused.getByRole("alert").first()).toBeVisible();
  await expect(refused).toHaveURL("/login");
  await blocked.close();
});

test("quem já tem conta aceita o convite com a senha de sempre e troca de negócio", async ({
  page,
}) => {
  const first = await createBookableBusiness({ name: "Clínica Um" });
  const second = await createBookableBusiness({ name: "Clínica Dois" });
  await signIn(page, second.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto("/painel/configuracoes/equipe");
  await page.getByRole("button", { name: "Convidar" }).click();
  await page.getByRole("dialog").getByLabel("E-mail").fill(first.owner);
  await page.getByRole("dialog").getByRole("button", { name: "Enviar convite" }).click();
  await expect(page.getByText("Convite enviado.")).toBeVisible();
  const link = await linkFromEmail("convite", first.owner);
  await page.getByRole("button", { name: "Sair" }).click();
  await page.waitForURL("/login");

  await page.goto(link);
  await expect(page.getByText("Você já tem uma conta com este e-mail.")).toBeVisible();
  await page.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(page.getByRole("heading", { name: "Convite aceito" })).toBeVisible();

  await signIn(page, first.owner);
  const banner = page.getByRole("banner");
  await expect(banner).toContainText("Clínica");
  const [here, there] = (await banner.textContent())?.includes("Clínica Um")
    ? ["Clínica Um", "Clínica Dois"]
    : ["Clínica Dois", "Clínica Um"];
  await page.getByRole("button", { name: "Trocar negócio" }).press("Enter");
  // O contorno do foco é branco na barra do topo. Aqui o fundo também é, e ele fica da cor do
  // texto.
  await page.keyboard.press("Tab");
  const other = page.getByRole("dialog").getByRole("button", { name: there });
  await other.focus();
  await expect(other).toHaveCSS("outline-style", "solid");
  const ring = () =>
    other.evaluate((element) => {
      const { outlineColor, color } = getComputedStyle(element);
      return outlineColor === color;
    });
  await expect.poll(ring).toBe(true);
  await other.click();
  await expect(banner).toContainText(there);
  await expect(banner).not.toContainText(here);
});

test("um convite que demora a sair não fecha o acesso aberto depois dele", async ({ page }) => {
  const business = await createBookableBusiness();
  await hire(business);
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto("/painel/configuracoes/equipe");
  const release = await hold(page, "**/api/team/invites");
  await page.getByRole("button", { name: "Convidar" }).click();
  const invite = page.getByRole("dialog", { name: "Convidar para a equipe" });
  await invite.getByLabel("E-mail").fill(`convidada-${business.slug}@agendaia.test`);
  await invite.getByRole("button", { name: "Enviar convite" }).click();
  await invite.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("list", { name: "Quem entra no painel" }).getByRole("button").last().click();
  const access = page.getByLabel("Pode entrar no painel");
  await expect(access).toBeChecked();
  release();
  await expect(page.getByText("Convite enviado.")).toBeVisible();
  await expect(access).toBeChecked();
});

test("senha esquecida: o link do e-mail troca, e a antiga deixa de valer", async ({ page }) => {
  const { owner } = await createBookableBusiness();
  await page.goto("/login");
  await page.getByRole("link", { name: "Esqueci a senha" }).click();
  await expect(page.getByRole("heading", { name: "Esqueci a senha" })).toBeVisible();
  // Aqui o e-mail é simulado, e a tela não deixa ninguém esperando pelo que não chega.
  await expect(page.getByText(/^O e-mail desta instalação é de demonstração/)).toBeVisible();
  await page.getByRole("textbox", { name: "E-mail" }).fill(owner);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(page.getByRole("status").filter({ hasText: owner })).toContainText(
    "vale por 1 hora",
  );
  // Quem usar esta aba depois não fica sabendo de quem é a conta.
  await page.goBack();
  await expect(page).toHaveURL("/login");
  await page.getByRole("link", { name: "Esqueci a senha" }).click();
  await expect(page.getByRole("textbox", { name: "E-mail" })).toHaveValue("");
  await expect(page.getByText(owner)).toHaveCount(0);

  const link = await linkFromEmail("redefinir-senha", owner);
  await page.goto(link);
  await expect(page.getByLabel("Senha nova")).toBeVisible();
  await expectNoBarriers(page, "Senha nova");
  await page.getByLabel("Senha nova").fill(PASSWORD);
  await page.getByRole("button", { name: "Trocar senha" }).click();
  await expect(page.getByText(/^Senha trocada\./)).toBeVisible();

  await signIn(page, owner);
  await expect(page.getByText("E-mail ou senha incorretos.")).toBeVisible();
  await signIn(page, owner, PASSWORD);
  await expect(page).toHaveURL("/painel");
});

test("a resposta se perdeu no caminho: a tela diz que é só entrar com a senha escolhida", async ({
  page,
  context,
}) => {
  const business = await createBookableBusiness();
  const email = `convidada-${business.slug}@agendaia.test`;
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto("/painel/configuracoes/equipe");
  await page.getByRole("button", { name: "Convidar" }).click();
  await page.getByRole("dialog").getByLabel("E-mail").fill(email);
  await page.getByRole("dialog").getByRole("button", { name: "Enviar convite" }).click();
  await expect(page.getByText("Convite enviado.")).toBeVisible();
  await context.clearCookies();

  await page.goto(await linkFromEmail("convite", email));
  await page.getByLabel("Seu nome").fill("Bia Lima");
  await page.getByLabel("Senha", { exact: true }).fill(PASSWORD);
  await loseAnswer(page, "**/api/auth/invite/accept");
  const accept = page.getByRole("button", { name: "Aceitar convite" });
  await accept.click();
  await expect(page.getByText(/^Não conseguimos conectar\./)).toBeVisible();
  // O teste guardaria o cookie da resposta que o navegador não viu.
  await context.clearCookies();
  await accept.click();
  await expect(page.getByRole("heading", { name: "Este convite não vale mais" })).toBeVisible();
  await page.getByRole("link", { name: "Entrar" }).click();
  await expect(page).toHaveURL("/login");
  await signIn(page, email, PASSWORD);
  await expect(page).toHaveURL("/painel");

  // Com a senha nova é igual: ela já foi trocada.
  await context.clearCookies();
  await page.goto("/esqueci-a-senha");
  await page.getByRole("textbox", { name: "E-mail" }).fill(email);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(page.getByRole("status").filter({ hasText: email })).toBeVisible();
  await page.goto(await linkFromEmail("redefinir-senha", email));
  const another = `${PASSWORD} de novo`;
  await page.getByLabel("Senha nova").fill(another);
  await loseAnswer(page, "**/api/auth/password-reset/confirm");
  const change = page.getByRole("button", { name: "Trocar senha" });
  await change.click();
  await expect(page.getByText(/^Não conseguimos conectar\./)).toBeVisible();
  await change.click();
  await expect(page.getByText(/Se você já trocou a senha por ele/)).toBeVisible();
  await page.getByRole("link", { name: "Entrar" }).click();
  await expect(page).toHaveURL("/login");
  await signIn(page, email, another);
  await expect(page).toHaveURL("/painel");
});

test("erram a senha de muitos lugares: a pessoa entra do mesmo jeito, é avisada e tira o aviso", async ({
  page,
  request,
}) => {
  const { owner } = await createBookableBusiness();
  for (let count = 0; count < 10; count += 1) {
    const data = { email: owner, password: "errada" };
    const attempt = await request.post("/api/auth/login", { headers: newAddress(), data });
    expect(attempt.status()).toBe(401);
  }
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  const warning = page.getByText("Tentaram entrar na sua conta de vários lugares diferentes.");
  await expect(warning).toBeVisible();
  await expectNoBarriers(page, "Painel com o aviso de conta atacada");
  await expect(page.getByRole("link", { name: "Trocar a senha" })).toHaveAttribute(
    "href",
    "/esqueci-a-senha",
  );

  await page.getByRole("button", { name: "Já vi" }).click();
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Agenda de hoje" })).toBeVisible();
  await expect(warning).toHaveCount(0);
});
