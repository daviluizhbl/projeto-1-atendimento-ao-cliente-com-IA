import { expect, test, type Page } from "@playwright/test";
import { callTeam, createBookableBusiness, withDatabase } from "./fixtures";
import { signIn } from "./sign-in";

// Uma pessoa da equipe diante das conversas que o robô não resolveu. O caminho inteiro, com o
// worker respondendo, está em conversation.spec.ts.

const INBOX = "/painel/atendimentos";
const waiting = (page: Page) => page.getByRole("list", { name: "Esperando a equipe" });
const chat = (page: Page, customer: string) => page.getByRole("article", { name: customer });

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
  await expect(open.getByRole("log")).toContainText(/acerta sem custo.*Conta de teste.*Enviando/);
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
    { body: "Oi, Renata! Venha amanhã, que a gente acerta sem custo.", status: "queued" },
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

  await open.getByRole("button", { name: "Encerrar" }).click();
  await expect(open.getByText(/^Conversa encerrada\. Se o cliente escrever de novo/)).toBeVisible();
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

  await withDatabase((prisma) =>
    prisma.message.create({
      data: {
        tenantId: business.tenantId,
        conversationId,
        body: "Ah, só mais uma coisa!",
        direction: "inbound",
        status: "received",
        authorType: "customer",
        handledAt: new Date(),
      },
    }),
  );
  await open.getByRole("button", { name: "Encerrar" }).click();
  await expect(open.getByRole("alert")).toBeVisible();
  // E a mensagem nova já está na tela para ser lida.
  await expect(open.getByRole("log")).toContainText("só mais uma coisa");
  await expect(open.getByText("Esperando a equipe.")).toBeVisible();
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
