import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { expectNoBarriers } from "./barriers";
import {
  bookFor,
  callTeam,
  createBookableBusiness,
  DAY,
  hire,
  TIMEZONE,
  withDatabase,
  type BookableBusiness,
} from "./fixtures";
import { signIn } from "./sign-in";

// O dono atendendo a um pedido do cliente sobre os dados dele, e dizendo por quanto tempo guardar.

const NAME = "Zuleica Quaresma";
const SAID = "Vocês têm horário para a Aurora?";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function open(page: Page, login: string, path: string): Promise<void> {
  await signIn(page, login);
  await expect(page).toHaveURL("/painel");
  await page.goto(path);
}

const customerOf = ({ tenantId }: BookableBusiness) =>
  withDatabase((prisma) => prisma.customer.findFirstOrThrow({ where: { tenantId, name: NAME } }));

/** Anota toda vez que um texto passa pela tela, mesmo que por um instante. */
async function watchFor(page: Page, text: string): Promise<() => Promise<boolean>> {
  await page.evaluate((wanted) => {
    const seen = window as unknown as { wasSeen?: boolean };
    new MutationObserver(() => {
      if (document.body.innerText.includes(wanted)) seen.wasSeen = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }, text);
  return () => page.evaluate(() => Boolean((window as unknown as { wasSeen?: boolean }).wasSeen));
}

test("o cliente pede uma cópia dos dados: o arquivo traz o que ele disse", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: NAME, text: SAID });
  const { id, phone } = await customerOf(business);
  await open(page, business.owner, `/painel/clientes/${id}`);

  const downloading = page.waitForEvent("download");
  await button(page, "Baixar uma cópia").click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe(`dados-do-cliente-${localDate(new Date(), TIMEZONE)}.json`);
  const copy: unknown = JSON.parse(await readFile(await file.path(), "utf8"));
  expect(copy).toMatchObject({
    negocio: "Estúdio Aberto",
    cadastro: { nome: NAME, telefone: phone },
    conversas: [{ mensagens: [{ de: "cliente", texto: SAID }] }],
  });
  await expect(page.getByText("Cópia baixada. Entregue só à própria pessoa.")).toBeVisible();
});

test("o cliente pede para apagar: some do painel, e a agenda continua batendo", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: NAME, text: SAID });
  const { id: customerId } = await customerOf(business);
  // Veio ontem, e ninguém marcou que terminou.
  const yesterday = addDaysToDate(localDate(new Date(), TIMEZONE), -1);
  const startsAt = instantAt(yesterday, 600, TIMEZONE);
  await bookFor(business, { startsAt, customer: "Só para o horário" });
  await withDatabase((prisma) =>
    prisma.appointment.updateMany({
      where: { tenantId: business.tenantId },
      data: { customerId },
    }),
  );
  await open(page, business.owner, `/painel/clientes/${customerId}`);
  await expect(page.getByRole("heading", { name: "Privacidade" })).toBeVisible();
  await expectNoBarriers(page, "Cadastro do cliente");

  await button(page, "Apagar os dados").click();
  const dialog = page.getByRole("dialog", { name: "Apagar os dados deste cliente?" });
  await expect(dialog).toBeVisible();
  await expectNoBarriers(page, "Apagar os dados");
  await dialog.getByRole("button", { name: "Voltar" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await customerOf(business)).toMatchObject({ id: customerId });

  const sawNotFound = await watchFor(page, "Não encontramos");
  await button(page, "Apagar os dados").click();
  await dialog.getByRole("button", { name: "Apagar os dados" }).click();
  await expect(page).toHaveURL("/painel/clientes");
  await expect(page.getByText("Dados apagados.", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Só para o horário/ })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(NAME) })).toHaveCount(0);
  expect(await sawNotFound(), "passou pela tela de não encontrado").toBe(false);

  await page.goto(`/painel/agenda?data=${yesterday}`);
  await page.getByRole("button", { name: /Corte/ }).first().click();
  const details = page.getByRole("dialog");
  await expect(details.getByText("Dados apagados")).toBeVisible();
  await expect(details.getByRole("link", { name: "Ver o cadastro" })).toHaveCount(0);
  // Sem saber quem é, não há por que esperar em outro dia: só encerrar.
  await expect(details.getByRole("button", { name: "Cancelar horário" })).toBeVisible();
  await expect(details.getByRole("button", { name: "Remarcar" })).toHaveCount(0);
  await expectNoBarriers(page, "Horário de quem teve os dados apagados");

  await page.goto(`/painel/atendimentos?situacao=encerradas&conversa=${conversationId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(SAID)).toHaveCount(0);
});

test("com horário marcado, diz o que fazer antes de apagar", async ({ page }) => {
  const business = await createBookableBusiness();
  await bookFor(business, { startsAt: instantAt(DAY, 600, TIMEZONE), customer: NAME });
  const { id } = await customerOf(business);
  await open(page, business.owner, `/painel/clientes/${id}`);
  await button(page, "Apagar os dados").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Apagar os dados" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Este cliente ainda tem horário marcado. Cancele o horário e tente de novo.",
  );
  expect(await customerOf(business)).toMatchObject({ id });
});

test("quem administra, mas não é dono, não mexe nos dados pessoais", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: NAME, text: SAID });
  const { id } = await customerOf(business);
  const admin = await hire(business);
  await withDatabase((prisma) =>
    prisma.membership.updateMany({
      where: { tenantId: business.tenantId, user: { email: admin } },
      data: { role: "admin" },
    }),
  );
  await open(page, admin, `/painel/clientes/${id}`);
  await expect(page.getByRole("heading", { name: "Avisos pelo WhatsApp" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Privacidade" })).toHaveCount(0);
  await page.goto("/painel/configuracoes");
  await expect(page.getByRole("link", { name: /^Situação/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Privacidade/ })).toHaveCount(0);
  await page.goto("/painel/configuracoes/privacidade");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Não encontramos/);
});

test("por quanto tempo guardar: encurtar pergunta antes, porque apaga", async ({ page }) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/configuracoes");
  await page.getByRole("link", { name: /^Privacidade/ }).click();
  const texts = page.getByLabel("O texto das conversas");
  const customers = page.getByLabel("O cadastro de quem não volta");
  await expect(texts).toHaveValue("180");
  await expect(customers).toHaveValue("730");
  const saved = page.getByText("Prazos salvos.", { exact: true });
  const stored = () =>
    withDatabase((prisma) =>
      prisma.tenantSettings.findUniqueOrThrow({
        where: { tenantId: business.tenantId },
        select: { messageRetentionDays: true, inactiveCustomerRetentionDays: true },
      }),
    );

  await customers.selectOption("3 anos");
  await button(page, "Salvar prazos").click();
  await expect(saved).toBeVisible();
  expect(await stored()).toEqual({
    messageRetentionDays: 180,
    inactiveCustomerRetentionDays: 1095,
  });

  await texts.selectOption("3 meses");
  await button(page, "Salvar prazos").click();
  const dialog = page.getByRole("dialog", { name: "Guardar por menos tempo?" });
  await expect(dialog).toBeVisible();
  await expectNoBarriers(page, "Guardar por menos tempo");
  await dialog.getByRole("button", { name: "Voltar" }).click();
  await expect(texts).toHaveValue("90");
  expect(await stored()).toMatchObject({ messageRetentionDays: 180 });

  await button(page, "Salvar prazos").click();
  await dialog.getByRole("button", { name: "Salvar e apagar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(stored).toMatchObject({ messageRetentionDays: 90 });
  await page.reload();
  await expect(texts).toHaveValue("90");
  await expect(customers).toHaveValue("1095");
});

test("a conversa antiga continua na lista, dizendo por que está sem texto", async ({ page }) => {
  const business = await createBookableBusiness();
  const conversationId = await callTeam(business, { customer: NAME, text: SAID });
  await withDatabase((prisma) =>
    prisma.message.updateMany({ where: { conversationId }, data: { body: null } }),
  );
  await open(page, business.owner, "/painel/atendimentos");
  await expect(page.getByText("Texto apagado: passou do prazo").first()).toBeVisible();
  await page.goto(`/painel/atendimentos?conversa=${conversationId}`);
  await expect(page.getByRole("log").getByText("Texto apagado: passou do prazo")).toBeVisible();
});
