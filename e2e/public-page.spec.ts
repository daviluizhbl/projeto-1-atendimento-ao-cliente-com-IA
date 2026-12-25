import { randomInt } from "node:crypto";
import { expect, test as base, type Page } from "@playwright/test";
import { instantAt } from "@/lib/time";
import {
  bookFor,
  createBookableBusiness,
  DAY,
  knowCode,
  TIMEZONE,
  withDatabase,
  type BookableBusiness,
} from "./fixtures";
import { newAddress } from "./network";

// O cliente final, do link ao horário marcado, sem cadastro e sem falar com ninguém.

const test = base.extend({ extraHTTPHeaders: async ({}, provide) => provide(newAddress()) });

const CODE = "123456";
const at = (hour: number) => instantAt(DAY, hour * 60, TIMEZONE);
const question = (page: Page, name: string) => page.getByRole("heading", { name });
const dayButton = (page: Page) =>
  page.getByRole("group", { name: "Dia", exact: true }).getByRole("button").nth(2);
const time = (page: Page, clock: string) => page.getByRole("button", { name: clock, exact: true });
/** O valor de uma linha da ficha. */
const line = (page: Page, label: string) =>
  page.locator("dl > div").filter({ hasText: label }).locator("dd").first();

/** Pede o código e o digita, como quem o recebeu no WhatsApp. */
async function confirmPhone(page: Page): Promise<string> {
  const phone = `119${randomInt(60_000_000, 99_999_999)}`;
  await page.getByRole("textbox", { name: "Celular com DDD" }).fill(phone);
  const sent = page.waitForResponse((response) => response.url().endsWith("/verifications"));
  await page.getByRole("button", { name: "Receber código" }).click();
  await knowCode((await (await sent).json()).id, CODE);
  await page.getByRole("textbox", { name: "Código" }).fill(CODE);
  await page.getByRole("button", { name: "Confirmar" }).click();
  return `(11) 9${phone.slice(3, 7)}-${phone.slice(7)}`;
}

/** Com um serviço e uma profissional só, a primeira pergunta já é o dia. */
async function openPage(page: Page, { slug }: BookableBusiness): Promise<void> {
  await page.goto(`/agendar/${slug}`);
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
}

async function reachSummary(page: Page, clock: string): Promise<string> {
  await dayButton(page).click();
  await time(page, clock).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  const phone = await confirmPhone(page);
  await expect(question(page, "Tudo certo?")).toBeVisible();
  return phone;
}

test("do link à confirmação: escolhe, vê o resumo, marca, muda e cancela", async ({ page }) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"], services: ["Barba"] });

  await page.goto(`/agendar/${business.slug}`);
  await expect(page).toHaveTitle("Marcar horário: Estúdio Aberto");
  await page.getByRole("button", { name: /^Corte/ }).click();
  await expect(question(page, "Com quem?")).toBeFocused();
  await page.getByRole("button", { name: "Tanto faz" }).click();
  await dayButton(page).click();
  await expect(page.getByRole("group", { name: "Manhã" })).toContainText(/^Manhã09:00.*11:45$/);
  await expect(page.getByRole("group", { name: "Tarde" })).toContainText(/^Tarde12:00.*17:30$/);
  await time(page, "10:00").click();
  const phone = await confirmPhone(page);

  // Tudo o que a pessoa precisa saber antes do "sim", inclusive quem atende.
  await expect(question(page, "Tudo certo?")).toBeVisible();
  await expect(line(page, "Serviço")).toHaveText("Corte, 30 min");
  await expect(line(page, "Com quem")).toHaveText(/^(Rita|Nina)$/);
  const host = await line(page, "Com quem").textContent();
  await expect(line(page, "Dia e hora")).toHaveText(/, às 10:00$/);
  await expect(line(page, "Preço")).toHaveText("R$ 50,00");
  await expect(line(page, "Celular")).toHaveText(phone);

  const confirm = page.getByRole("button", { name: "Marcar horário" });
  await confirm.click();
  await expect(page.getByLabel("Seu nome")).toHaveAccessibleDescription("Informe seu nome.");
  await page.getByLabel("Seu nome").fill("Bia Prado");
  await confirm.click();
  await expect(page.getByRole("heading", { name: "Horário marcado" })).toBeFocused();
  await expect(line(page, "Com quem")).toHaveText(host ?? "");

  await page.getByRole("link", { name: "Ver seus horários" }).click();
  await expect(page.getByRole("heading", { name: "Seus horários" })).toBeVisible();
  await page.getByRole("button", { name: /^Mudar horário: .*, às 10:00$/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "15:15", exact: true }).click();
  const moving = page.getByRole("dialog", { name: "Mudar para este horário?" });
  await expect(moving).toContainText(/às 10:00.*às 15:15/);
  await moving.getByRole("button", { name: "Mudar horário" }).click();
  await expect(page.getByText(/^Horário mudado para .*, às 15:15\.$/)).toBeVisible();

  await page.getByRole("button", { name: /^Cancelar: .*, às 15:15$/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar horário" }).click();
  await expect(page.getByText("Nenhum horário marcado daqui para a frente.")).toBeVisible();

  // De volta, a ficha está em branco: "Horário marcado" já não seria verdade.
  await page.getByRole("banner").getByRole("link", { name: "Marcar horário" }).click();
  await expect(question(page, "O que você quer fazer?")).toBeVisible();
});

test("alguém marcou primeiro: volta para os horários e diz por quê", async ({ page }) => {
  const business = await createBookableBusiness();
  await openPage(page, business);
  await reachSummary(page, "10:00");
  await page.getByLabel("Seu nome").fill("Caio");

  await bookFor(business, { startsAt: at(10), customer: "Quem chegou antes" });
  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(question(page, "Que dia e que hora?")).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "não está disponível" })).toBeVisible();
  await expect(time(page, "10:30")).toBeVisible();
  await expect(time(page, "10:00")).toHaveCount(0);

  await time(page, "10:30").click();
  await expect(page.getByLabel("Seu nome")).toHaveValue("Caio");
  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(page.getByRole("heading", { name: "Horário marcado" })).toBeVisible();
});

test("a resposta se perdeu no caminho: tentar de novo não marca duas vezes", async ({ page }) => {
  const business = await createBookableBusiness();
  await openPage(page, business);
  await reachSummary(page, "14:00");
  await page.getByLabel("Seu nome").fill("Eva");

  // O servidor marca, mas a internet cai antes de o navegador saber.
  await page.route(
    "**/appointments",
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  const confirm = page.getByRole("button", { name: "Marcar horário" });
  await confirm.click();
  await expect(page.getByText(/^Não conseguimos conectar\./)).toBeVisible();
  await confirm.click();
  await expect(page.getByRole("heading", { name: "Horário marcado" })).toBeVisible();
  const { tenantId } = business;
  const booked = await withDatabase((prisma) => prisma.appointment.count({ where: { tenantId } }));
  expect(booked).toBe(1);
});

test("a visita venceu antes do botão: confirma o celular de novo e não perde o que escolheu", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await openPage(page, business);
  await reachSummary(page, "14:00");
  await page.getByLabel("Seu nome").fill("Eva");

  const { tenantId } = business;
  await withDatabase((prisma) =>
    prisma.phoneVerification.updateMany({
      where: { tenantId },
      data: { sessionExpiresAt: new Date() },
    }),
  );
  const confirm = page.getByRole("button", { name: "Marcar horário" });
  await confirm.click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await expect(page.getByText("Confirme de novo para marcar.")).toBeVisible();
  await expect(line(page, "Dia e hora")).toHaveText(/, às 14:00$/);

  await confirmPhone(page);
  await expect(page.getByLabel("Seu nome")).toHaveValue("Eva");
  await confirm.click();
  await expect(page.getByRole("heading", { name: "Horário marcado" })).toBeVisible();
});

test("o preço mudou no meio do caminho: nada é marcado sem a pessoa ver o novo", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const { serviceId: id, tenantId } = business;
  await openPage(page, business);
  await reachSummary(page, "11:00");
  await page.getByLabel("Seu nome").fill("Duda");

  await withDatabase((prisma) =>
    prisma.service.update({ where: { id }, data: { priceCents: 65_00 } }),
  );
  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(
    page.getByText("O preço deste serviço mudou. Confira antes de marcar."),
  ).toBeVisible();
  await expect(line(page, "Preço")).toHaveText("R$ 65,00");
  const booked = () => withDatabase((prisma) => prisma.appointment.count({ where: { tenantId } }));
  expect(await booked()).toBe(0);

  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(page.getByRole("heading", { name: "Horário marcado" })).toBeVisible();
  await expect(line(page, "Preço")).toHaveText("R$ 65,00");
  expect(await booked()).toBe(1);
});

test("'Não é você?' encerra a visita: quem pega o aparelho depois começa do zero", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const banner = page.getByRole("banner");
  await openPage(page, business);
  const phone = await reachSummary(page, "12:00");
  await page.getByLabel("Seu nome").fill("Quem estava antes");

  await banner.getByRole("link", { name: "Seus horários" }).click();
  await expect(page.getByText(`Marcados com o celular ${phone}.`)).toBeVisible();
  await page.getByRole("button", { name: "Não é você?" }).click();
  await expect(page.getByRole("textbox", { name: "Celular com DDD" })).toBeVisible();
  await expect(page.getByText(phone)).toHaveCount(0);

  await banner.getByRole("link", { name: "Marcar horário" }).click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await reachSummary(page, "11:00");
  await expect(page.getByLabel("Seu nome")).toHaveValue("");

  // Pela ficha, ficam as escolhas de quem está com o aparelho, e sai o que é de outra pessoa.
  await page.getByLabel("Seu nome").fill("Quem estava antes");
  await page.getByRole("button", { name: "Não é você?" }).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await expect(line(page, "Dia e hora")).toHaveText(/às 11:00$/);
  await confirmPhone(page);
  await expect(page.getByLabel("Seu nome")).toHaveValue("");
});

test("sem WhatsApp ligado, mostra os horários e o telefone de quem marca", async ({ page }) => {
  const business = await createBookableBusiness();
  await withDatabase((prisma) =>
    prisma.messagingChannel.updateMany({
      where: { tenantId: business.tenantId },
      data: { active: false },
    }),
  );
  await page.goto(`/agendar/${business.slug}`);
  await expect(page.getByText("são marcados direto com o estabelecimento")).toBeVisible();
  const call = page.getByRole("main").getByRole("link", { name: "(11) 3333-4444" });
  await expect(call).toHaveAttribute("href", "tel:+551133334444");
  await expect(time(page, "10:00")).toBeVisible();
});

test("link que não existe explica o que fazer, sem apontar para o painel", async ({ page }) => {
  await page.goto("/agendar/nunca-existiu");
  await expect(
    page.getByRole("heading", { name: "Não encontramos este estabelecimento" }),
  ).toBeVisible();
  await expect(page.getByRole("link")).toHaveCount(0);
});

test.describe("com o aparelho em outro fuso", () => {
  test.use({ timezoneId: "Asia/Tokyo" });

  test("a hora escolhida é a do negócio, na tela e no que fica marcado", async ({ page }) => {
    const business = await createBookableBusiness();
    await openPage(page, business);
    await dayButton(page).click();
    await expect(page.getByRole("group", { name: "Manhã" })).toContainText(/^Manhã09:00/);
    await reachSummary(page, "10:00");
    await expect(line(page, "Dia e hora")).toHaveText(/, às 10:00$/);
    await page.getByLabel("Seu nome").fill("Ivo");
    await page.getByRole("button", { name: "Marcar horário" }).click();
    await expect(page.getByRole("heading", { name: "Horário marcado" })).toBeVisible();

    const { tenantId } = business;
    const booked = await withDatabase((prisma) =>
      prisma.appointment.findFirst({ where: { tenantId }, select: { startsAt: true } }),
    );
    expect(booked).toEqual({ startsAt: at(10) });
  });
});
