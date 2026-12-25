import { expect, test, type Page, type Request } from "@playwright/test";
import {
  callTeam,
  createBookableBusiness,
  joinTeam,
  moveTo,
  withDatabase,
  writeAs,
} from "./fixtures";
import { signIn } from "./sign-in";

// O que não depende de quem está no balcão: a internet cai, a versão muda, a sessão termina, o dia
// vira, o aparelho é antigo, outra aba muda de negócio. Nada disso pode custar o que já foi
// digitado, nem gravar no lugar errado.

const log = (page: Page) => page.getByRole("log", { name: "Mensagens" });
const reply = (page: Page) => page.getByLabel("Sua resposta");

/** A página pedida pelo Next para se atualizar, e não por quem navega. */
const isRefresh = (request: Request): boolean => request.headers()["rsc"] === "1";

async function openPanel(page: Page, owner: string, address: string): Promise<void> {
  // Com o relógio na mão do teste, o intervalo entre as atualizações passa na hora.
  await page.clock.install();
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(address);
}

test("a internet cai no meio de uma resposta: o texto fica, e a conversa volta a andar", async ({
  page,
  context,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await openPanel(page, business.owner, `/painel/atendimentos?conversa=${conversationId}`);
  await reply(page).fill("Oi, Caio! Já vejo");

  await context.setOffline(true);
  await page.clock.fastForward(20_000);
  await expect(page.getByText("Sem resposta do servidor")).toHaveCount(0);
  await page.clock.fastForward(20_000);
  await expect(page.getByText("Sem resposta do servidor")).toBeVisible();
  await expect(log(page)).toContainText("Tem alguém aí?");
  await expect(reply(page)).toHaveValue("Oi, Caio! Já vejo");

  await context.setOffline(false);
  await writeAs(business, conversationId, "Voltei!");
  await page.clock.fastForward(20_000);
  await expect(log(page)).toContainText("Voltei!");
  await expect(reply(page)).toHaveValue("Oi, Caio! Já vejo");
  await expect(page.getByText("Sem resposta do servidor")).toHaveCount(0);
});

test("uma versão nova recarrega a página, e a resposta pela metade continua lá", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await openPanel(page, business.owner, `/painel/atendimentos?conversa=${conversationId}`);
  await reply(page).fill("Oi, Caio! Já vejo");

  // É assim que o Next percebe que o servidor não é mais o mesmo: a resposta não é a esperada.
  let refreshes = 0;
  await page.route("**/painel/atendimentos?**", async (route) => {
    if (!isRefresh(route.request())) return route.continue();
    refreshes += 1;
    await route.fulfill({ status: 200, contentType: "text/html", body: "<html></html>" });
  });
  const reloaded = page.waitForEvent("load");
  await page.clock.fastForward(6_000);
  await reloaded;
  expect(refreshes).toBeGreaterThan(0);
  await expect(reply(page)).toHaveValue("Oi, Caio! Já vejo");
});

test("com um diálogo aberto, a página atrás dele não se atualiza sozinha", async ({ page }) => {
  const { owner } = await createBookableBusiness();
  await openPanel(page, owner, "/painel/agenda");
  await page.getByRole("button", { name: "Marcar horário" }).click();
  const dialog = page.getByRole("dialog", { name: "Marcar horário" });
  await dialog.getByLabel("Nome do cliente").fill("Duda");

  const refreshes: Request[] = [];
  page.on("request", (request) => {
    if (isRefresh(request) && request.url().includes("/painel/agenda")) refreshes.push(request);
  });
  await page.clock.fastForward(60_000);
  await page.clock.runFor(2_000);
  await expect(dialog.getByLabel("Nome do cliente")).toHaveValue("Duda");
  expect(refreshes).toEqual([]);

  // Fechado o diálogo, ela volta a ficar em dia.
  await dialog.getByRole("button", { name: "Fechar" }).click();
  await page.clock.fastForward(60_000);
  await expect.poll(() => refreshes.length).toBeGreaterThan(0);
});

test("a sessão termina enquanto alguém responde: avisa, e o texto não se perde", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await openPanel(page, business.owner, `/painel/atendimentos?conversa=${conversationId}`);
  await reply(page).fill("Oi, Caio! Já vejo");

  await withDatabase((prisma) =>
    prisma.session.deleteMany({ where: { tenantId: business.tenantId } }),
  );
  await page.clock.fastForward(20_000);
  await expect(page.getByText("Sua sessão terminou.")).toBeVisible();
  await expect(reply(page)).toHaveValue("Oi, Caio! Já vejo");

  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Entre novamente" })).toBeVisible();
  const opened = page.waitForEvent("popup");
  await page.getByRole("alert").getByRole("link", { name: "Entrar em outra aba" }).click();
  const login = await opened;
  await login.getByLabel("E-mail").fill(business.owner);
  await login.getByLabel("Senha").fill("agendaia-dev-123");
  await login.getByRole("button", { name: "Entrar" }).click();
  await expect(login).toHaveURL("/painel");

  // De volta à primeira aba, é só mandar de novo.
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(log(page)).toContainText("Oi, Caio! Já vejo");
  await expect(page.getByText("Sua sessão terminou.")).toHaveCount(0);
});

test("ficha de cliente aberta de um dia para o outro: marcar abre em hoje, e o digitado fica", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await moveTo(business, "Pacific/Pago_Pago");
  await callTeam(business, { customer: "Duda", text: "Oi" });
  await openPanel(page, business.owner, "/painel/clientes");
  await page.getByRole("link", { name: "Duda" }).click();
  const dayToBook = async () => {
    await page.getByRole("button", { name: "Marcar horário" }).click();
    const dialog = page.getByRole("dialog", { name: "Marcar horário" });
    const day = await dialog.getByLabel("Dia", { exact: true }).inputValue();
    await dialog.getByRole("button", { name: "Fechar" }).click();
    return day;
  };
  const yesterday = await dayToBook();
  await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Eduarda");

  await moveTo(business, "Pacific/Kiritimati");
  await page.clock.fastForward("12:00:00");
  await expect.poll(dayToBook).not.toBe(yesterday);
  await expect(page.getByRole("textbox", { name: "Nome", exact: true })).toHaveValue("Eduarda");
});

test("navegador de 2023, sem as novidades de 2024, também marca horário", async ({ page }) => {
  const { slug } = await createBookableBusiness();
  await page.addInitScript(() => {
    // Só existe a partir do Safari 17.4 e do Chrome 116. O Next atende do Safari 16.4 em diante.
    Reflect.deleteProperty(AbortSignal, "any");
  });
  await page.goto(`/agendar/${slug}`);
  // Hoje e amanhã podem já não ter o horário das nove.
  await page.getByRole("group", { name: "Dia", exact: true }).getByRole("button").nth(2).click();
  await expect(page.getByRole("button", { name: "09:00", exact: true })).toBeVisible();
});

test.describe("quem trabalha em dois negócios, com uma aba em cada", () => {
  const PROFILE = "/painel/configuracoes/negocio";

  async function openBoth(page: Page) {
    const first = await createBookableBusiness({ name: "Clínica Um" });
    const second = await createBookableBusiness({ name: "Clínica Dois" });
    await joinTeam(second, first.owner);
    await openPanel(page, first.owner, PROFILE);
    await expect(page.getByRole("banner")).toContainText("Clínica Um");
    const other = await page.context().newPage();
    await other.goto("/painel");
    return { first, second, other };
  }

  async function switchTo(page: Page, name: string): Promise<void> {
    await page.getByRole("button", { name: "Trocar negócio" }).click();
    await page.getByRole("dialog").getByRole("button", { name }).click();
    await expect(page.getByRole("banner")).toContainText(name);
  }

  const leftBehind = (page: Page) => page.getByRole("dialog", { name: "Esta aba ficou para trás" });

  test("trocar em uma avisa a outra na hora", async ({ page }) => {
    const { other } = await openBoth(page);
    await switchTo(other, "Clínica Dois");
    await expect(leftBehind(other)).toHaveCount(0);

    await expect(leftBehind(page)).toContainText("Esta ainda mostra Clínica Um");
    await leftBehind(page).getByRole("button", { name: "Recarregar" }).click();
    await expect(page.getByRole("banner")).toContainText("Clínica Dois");
    await expect(leftBehind(page)).toHaveCount(0);
  });

  test("sem esse recado, quem recusa gravar no outro negócio é o servidor", async ({ page }) => {
    await page.context().addInitScript(() => {
      Reflect.deleteProperty(window, "BroadcastChannel");
    });
    const { second, other } = await openBoth(page);
    await switchTo(other, "Clínica Dois");

    await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Clínica Um Renovada");
    await page.getByRole("button", { name: "Salvar dados" }).click();
    await expect(leftBehind(page)).toBeVisible();
    const { name } = await withDatabase((prisma) =>
      prisma.tenant.findUniqueOrThrow({ where: { id: second.tenantId } }),
    );
    expect(name).toBe("Clínica Dois");
  });

  test("sair em uma aba fecha o painel nas outras", async ({ page }) => {
    const { other } = await openBoth(page);
    await other.getByRole("button", { name: "Sair" }).click();
    await expect(other).toHaveURL("/login");
    await expect(page).toHaveURL("/login");
  });
});
