import { expect, test, type Page } from "@playwright/test";
import { expectNoBarriers } from "./barriers";
import { callTeam, createBookableBusiness, suggest, withDatabase, writeAs } from "./fixtures";
import { hold, isRefresh } from "./network";
import { signIn } from "./sign-in";

// Uma pessoa da equipe diante das conversas que o robô não resolveu. O caminho inteiro, com o
// worker respondendo, está em conversation.spec.ts.

const INBOX = "/painel/atendimentos";
const waiting = (page: Page) => page.getByRole("list", { name: "Esperando a equipe" });
const chat = (page: Page, customer: string) => page.getByRole("article", { name: customer });
/** Na lista de quem espera. */
const row = (page: Page, customer: string) =>
  waiting(page).getByRole("link", { name: new RegExp(customer) });
/** No celular, a lista e a conversa são telas diferentes. */
async function openChat(page: Page, customer: string): Promise<void> {
  const back = page.getByRole("link", { name: "Todas as conversas" });
  if (await back.isVisible()) await back.click();
  await row(page, customer).click();
}
const closing = (page: Page) => page.getByRole("dialog", { name: "Encerrar a conversa?" });

async function openInbox(page: Page, owner: string): Promise<void> {
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(INBOX);
  await expect(page.getByRole("heading", { name: "Atendimentos" })).toBeVisible();
}

test("a categoria e a prioridade separam o que é urgente", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: "Caio", text: "Dão nota?", category: "financeiro" });
  await callTeam(business, {
    customer: "Renata",
    text: "Quero reclamar do corte",
    category: "reclamacoes",
    priority: "alta",
  });
  await openInbox(page, business.owner);

  const rows = waiting(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  // Renata escreveu depois, mas é mais urgente.
  await expect(rows.nth(0)).toContainText(/Renata.*Quero reclamar do corte.*Reclamação.*alta/);
  await expect(rows.nth(1)).toContainText(/Caio.*Financeiro.*Prioridade média/);

  await page.getByLabel("Categoria").selectOption("Financeiro");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Caio");
  await page.getByLabel("Prioridade").selectOption("Alta");
  await expect(page.getByText("Nenhuma conversa com estes filtros")).toBeVisible();
  await page.getByRole("link", { name: "Ver todas as abertas" }).click();
  await expect(rows).toHaveCount(2);
});

test("a sugestão da IA só sai depois que alguém confere, edita e envia", async ({ page }) => {
  const business = await createBookableBusiness();
  const draft = "Oi, Renata! Sentimos muito. Pode contar mais?";
  const conversationId = await callTeam(business, {
    customer: "Renata",
    text: "Quero reclamar do corte",
    draft,
  });
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();

  const open = chat(page, "Renata");
  await expect(open.getByText("O cliente pediu para falar com uma pessoa.")).toBeVisible();
  const reply = open.getByLabel("Sua resposta");
  await expect(reply).toHaveValue(draft);
  await expect(reply).toHaveAccessibleDescription(/Sugestão da IA.*nada saiu ainda/);
  await expect(open.getByRole("log")).not.toContainText("Sentimos muito");

  await reply.fill("Oi, Renata! Venha amanhã, que a gente acerta sem custo.");
  await open.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByText("Mensagem enviada.")).toBeVisible();
  // O worker de conversation.spec.ts usa o mesmo banco, e pode entregar antes de a tela perguntar.
  await expect(open.getByRole("log")).toContainText(
    /acerta sem custo.*Conta de teste.*(Enviando|Enviada)/,
  );
  await expect(reply).toHaveValue("");
  // Responder é assumir: o robô para, e a conversa sai da fila de quem espera.
  await expect(open.getByText("Com você")).toBeVisible();

  const messages = await withDatabase((prisma) =>
    prisma.message.findMany({
      where: { conversationId, direction: "outbound" },
      select: { body: true, status: true },
      orderBy: { createdAt: "asc" },
    }),
  );
  expect(messages).toEqual([
    { body: draft, status: "discarded" },
    {
      body: "Oi, Renata! Venha amanhã, que a gente acerta sem custo.",
      status: expect.stringMatching(/^(queued|sent)$/),
    },
  ]);
});

test("assume, devolve ao robô e encerra", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: "Caio", text: "Oi, tem alguém aí?" });
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  const open = chat(page, "Caio");

  await open.getByRole("button", { name: "Assumir" }).click();
  await expect(page.getByText("A conversa é sua. O robô não responde mais.")).toBeVisible();
  await expect(open.getByText("Com você")).toBeVisible();
  await expect(open.getByRole("button", { name: "Assumir" })).toHaveCount(0);

  await open.getByRole("button", { name: "Devolver ao robô" }).click();
  await expect(open.getByText("Com o robô")).toBeVisible();
  await expect(open.getByLabel("Sua resposta")).toHaveAccessibleDescription(
    "Ao enviar, você assume a conversa e o robô para de responder.",
  );

  // Não tem volta: um toque sem querer, ao lado de "Devolver ao robô", não encerra.
  await open.getByRole("button", { name: "Encerrar" }).click();
  await expectNoBarriers(page, "Encerrar a conversa");
  await closing(page).getByRole("button", { name: "Voltar" }).click();
  await expect(open.getByText("Com o robô")).toBeVisible();
  await open.getByRole("button", { name: "Encerrar" }).click();
  await closing(page).getByRole("button", { name: "Encerrar" }).click();
  await expect(open.getByText(/^Conversa encerrada\. Se o cliente escrever de novo/)).toBeVisible();
  await expect(closing(page)).toHaveCount(0);
  await expect(open.getByLabel("Sua resposta")).toHaveCount(0);
});

test("o cliente escreveu nesse meio-tempo: a conversa não se encerra sem ser lida", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Duda", text: "Até mais" });
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  const open = chat(page, "Duda");
  await expect(open.getByRole("log")).toContainText("Até mais");

  await writeAs(business, conversationId, "Ah, só mais uma coisa!");
  await open.getByRole("button", { name: "Encerrar" }).click();
  await closing(page).getByRole("button", { name: "Encerrar" }).click();
  await expect(closing(page)).toHaveCount(0);
  await expect(open.getByRole("alert")).toBeVisible();
  // E a mensagem nova já está na tela para ser lida.
  await expect(open.getByRole("log")).toContainText("só mais uma coisa");
  await expect(open.getByText("Esperando a equipe.")).toBeVisible();
});

test("lendo mais acima, a mensagem nova se anuncia, e a resposta espera por ela", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Duda", text: "Oi" });
  for (let line = 1; line <= 30; line += 1) {
    await writeAs(business, conversationId, `linha ${line}`);
  }
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  const open = chat(page, "Duda");
  const log = open.getByRole("log");
  await expect(log.getByText("linha 30", { exact: true })).toBeInViewport();
  await log.evaluate((box) => box.scrollTo({ top: 0 }));
  await open.getByLabel("Sua resposta").fill("Pode vir às 15h");

  const news = "Mudou tudo: hoje não dá mais";
  await writeAs(business, conversationId, news);
  const marker = open.getByRole("button", { name: "Mensagem nova" });
  await expect(marker).toBeVisible({ timeout: 10_000 });
  await expect(log.getByText("linha 1", { exact: true })).toBeInViewport();
  await open.getByRole("button", { name: "Enviar" }).click();
  await expect(open.getByRole("alert")).toContainText("Chegou mensagem nova nesta conversa");
  await expect(open.getByLabel("Sua resposta")).toHaveValue("Pode vir às 15h");

  await marker.click();
  await expect(marker).toHaveCount(0);
  // Inteira, com a hora embaixo, e as setas do teclado já rolam a conversa.
  const last = log.getByRole("listitem").last();
  await expect(last).toContainText(news);
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(log).toBeFocused();
  await open.getByLabel("Sua resposta").fill("Sem problema! Amanhã às 15h?");
  await open.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByText("Mensagem enviada.")).toBeVisible();
});

test("a sugestão da IA sai de cena quando o cliente escreve de novo", async ({ page }) => {
  const business = await createBookableBusiness();
  const draft = "Oi, Renata! Sentimos muito. Pode contar mais?";
  const conversationId = await callTeam(business, {
    customer: "Renata",
    text: "Quero reclamar do corte",
    draft,
  });
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  const open = chat(page, "Renata");
  const reply = open.getByLabel("Sua resposta");
  await expect(reply).toHaveValue(draft);

  await writeAs(business, conversationId, "Deixa, já resolvi");
  await expect(open.getByRole("log")).toContainText("já resolvi", { timeout: 10_000 });
  await expect(reply).toHaveValue("");
  await expect(reply).toHaveAccessibleDescription(/não contava com a mensagem nova/);
});

test("a sugestão já respondida não volta ao campo enquanto a tela se atualiza", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const draft = "Oi, Renata! Sentimos muito. Pode contar mais?";
  await callTeam(business, { customer: "Renata", text: "Quero reclamar do corte", draft });
  await openInbox(page, business.owner);
  await openChat(page, "Renata");
  const open = chat(page, "Renata");
  const reply = open.getByLabel("Sua resposta");
  await expect(reply).toHaveValue(draft);
  await reply.fill("Venha amanhã, que a gente acerta.");

  const release = await hold(page, "**/painel/atendimentos?**", isRefresh);
  const answered = page.waitForResponse((response) => response.url().endsWith("/messages"));
  await open.getByRole("button", { name: "Enviar" }).click();
  await answered;
  await expect(reply).toHaveValue("");
  release();
  await expect(open.getByRole("log")).toContainText("que a gente acerta");
  await expect(reply).toHaveValue("");
});

test("'Escrever do zero' dispensa só aquela sugestão: a próxima aparece", async ({ page }) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, {
    customer: "Renata",
    text: "Quero reclamar do corte",
    draft: "Oi, Renata! Pode contar mais?",
  });
  await openInbox(page, business.owner);
  await openChat(page, "Renata");
  const reply = chat(page, "Renata").getByLabel("Sua resposta");
  await chat(page, "Renata").getByRole("button", { name: "Escrever do zero" }).click();
  await expect(reply).toHaveValue("");
  await expect(reply).toBeFocused();

  await writeAs(business, conversationId, "Ficou torto atrás");
  await suggest(business, conversationId, "Que pena! Quer passar aqui amanhã?");
  await expect(reply).toHaveValue("Que pena! Quer passar aqui amanhã?", { timeout: 10_000 });
});

test("algo falha quando já se está em outra conversa: a tela diz em qual foi", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await callTeam(business, { customer: "Bia", text: "Oi" });
  await openInbox(page, business.owner);
  await openChat(page, "Caio");
  await page.route(/\/(messages|release)$/, async (route) => {
    await expect(chat(page, "Bia")).toBeVisible();
    await route.abort();
  });
  const caio = chat(page, "Caio");
  await caio.getByLabel("Sua resposta").fill("Oi, Caio!");
  await caio.getByRole("button", { name: "Enviar" }).click();
  await openChat(page, "Bia");
  await expect(page.getByText(/^A mensagem para Caio não foi enviada\./)).toBeVisible();

  await openChat(page, "Caio");
  await expect(caio.getByLabel("Sua resposta")).toHaveValue("Oi, Caio!");
  await caio.getByRole("button", { name: "Devolver ao robô" }).click();
  await openChat(page, "Bia");
  await expect(page.getByText(/^A conversa com Caio continua como estava\./)).toBeVisible();
});

test("quem volta à conversa com o envio ainda a caminho não manda de novo", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await callTeam(business, { customer: "Bia", text: "Oi" });
  await openInbox(page, business.owner);
  await openChat(page, "Caio");
  let sent = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/messages")) sent += 1;
  });
  const release = await hold(page, "**/messages");
  const reply = chat(page, "Caio").getByLabel("Sua resposta");
  await reply.fill("Oi, Caio!");
  await chat(page, "Caio").getByRole("button", { name: "Enviar" }).click();
  await openChat(page, "Bia");
  await expect(chat(page, "Bia")).toBeVisible();

  await openChat(page, "Caio");
  await expect(chat(page, "Caio").getByRole("button", { name: "Enviando…" })).toBeVisible();
  await reply.press("Control+Enter");
  release();
  await expect(page.getByText("Mensagem enviada.")).toBeVisible();
  await expect(reply).toHaveValue("");
  expect(sent).toBe(1);
});

test("o atalho do teclado, apertado duas vezes, manda uma mensagem só", async ({ page }) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  const open = chat(page, "Caio");
  const reply = open.getByLabel("Sua resposta");
  await reply.fill("Oi, Caio!");
  for (let press = 0; press < 4; press += 1) await reply.press("Control+Enter");
  await expect(page.getByText("Mensagem enviada.")).toBeVisible();
  await expect(reply).toHaveValue("");
  await reply.press("Control+Enter");
  await expect(open.getByRole("alert")).toContainText("Escreva a mensagem.");
  const sent = await withDatabase((prisma) =>
    prisma.message.count({ where: { conversationId, direction: "outbound" } }),
  );
  expect(sent).toBe(1);
});

test("a resposta pela metade espera quem abre outra conversa, e sobra se um colega a encerra", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const caio = await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await callTeam(business, { customer: "Bia", text: "Oi" });
  await openInbox(page, business.owner);

  await openChat(page, "Caio");
  const reply = chat(page, "Caio").getByLabel("Sua resposta");
  await reply.fill("Oi, Caio! O preço é");
  await openChat(page, "Bia");
  await expect(chat(page, "Bia").getByLabel("Sua resposta")).toHaveValue("");
  await openChat(page, "Caio");
  await expect(reply).toHaveValue("Oi, Caio! O preço é");

  await reply.focus();
  await withDatabase((prisma) =>
    prisma.conversation.update({ where: { id: caio }, data: { status: "closed" } }),
  );
  const unsent = page.getByRole("heading", { name: "O que você escrevia não foi enviado" });
  await expect(unsent).toBeVisible({ timeout: 10_000 });
  await expect(chat(page, "Caio")).toContainText("Oi, Caio! O preço é");
  // O campo sumiu debaixo de quem escrevia: a tela diz por quê, e o foco não vai parar no topo.
  await expect(page.getByText("Conversa encerrada.", { exact: true })).toBeVisible();
  await expect(chat(page, "Caio")).toBeFocused();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(unsent).toHaveCount(0);

  // Quem usar o computador depois não encontra o que esta pessoa escrevia.
  await openChat(page, "Bia");
  await chat(page, "Bia").getByLabel("Sua resposta").fill("Particular");
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL("/login");
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("Particular");
});

test("o cliente volta a escrever a quem já o atendia: a conversa acende de novo", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Caio", text: "Tem alguém aí?" });
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  const open = chat(page, "Caio");
  await open.getByLabel("Sua resposta").fill("Oi, Caio!");
  await open.getByRole("button", { name: "Enviar" }).click();
  await expect(open.getByText("Com você")).toBeVisible();

  await page.goto("/painel/servicos");
  const alert = page.getByText("1 cliente espera resposta.");
  await expect(alert).toHaveCount(0);
  await writeAs(business, conversationId, "E o preço?");
  await page.reload();
  await expect(alert).toBeVisible();
  await page.getByRole("link", { name: "Responder" }).click();
  const taken = page.getByRole("list", { name: "Com a equipe" }).getByRole("link");
  await expect(taken).toContainText(/Caio.*E o preço\?.*Sem resposta/);
});

test("mais de cinquenta esperando: todas se alcançam da lista", async ({ page }) => {
  const business = await createBookableBusiness();
  const { tenantId } = business;
  await withDatabase(async (prisma) => {
    const { id: channelId } = await prisma.messagingChannel.findFirstOrThrow({
      where: { tenantId },
    });
    const customers = await prisma.customer.createManyAndReturn({
      data: Array.from({ length: 53 }, (_, index) => ({ tenantId, name: `Cliente ${index}` })),
    });
    await prisma.conversation.createMany({
      data: customers.map(({ id: customerId }) => ({
        ...{ tenantId, channelId, customerId, status: "waiting_human" as const },
        lastMessageAt: new Date(),
      })),
    });
  });
  await openInbox(page, business.owner);
  await expect(waiting(page).getByRole("listitem")).toHaveCount(50);
  await page.getByRole("link", { name: "Ver mais conversas" }).click();
  await expect(waiting(page).getByRole("listitem")).toHaveCount(53);
});

test("passadas 24 horas, diz que o WhatsApp não entrega em vez de deixar escrever", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: "Eva", text: "Olá" });
  await withDatabase((prisma) =>
    prisma.message.updateMany({
      where: { conversationId },
      data: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) },
    }),
  );
  await openInbox(page, business.owner);
  await waiting(page).getByRole("link").click();
  await expect(chat(page, "Eva").getByText(/^Faz mais de 24 horas/)).toBeVisible();
  await expect(page.getByLabel("Sua resposta")).toHaveCount(0);
});
