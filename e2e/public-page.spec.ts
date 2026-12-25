import { expect, type Page } from "@playwright/test";
import { expectNoBarriers } from "./barriers";
import { bookFor, createBookableBusiness, withDatabase } from "./fixtures";
import { loseAnswer } from "./network";
import {
  askCode,
  at,
  confirm,
  confirmPhone,
  dayButton,
  done,
  expireVisits,
  line,
  openPage,
  question,
  reachSummary,
  shown,
  test,
  time,
} from "./visitor";

// O cliente final, do link ao horário marcado, sem cadastro e sem falar com ninguém.

test("do link à confirmação: escolhe, vê o resumo, marca, muda e cancela", async ({ page }) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"], services: ["Barba"] });

  await page.goto(`/agendar/${business.slug}`);
  await expect(page).toHaveTitle("Marcar horário: Estúdio Aberto");
  await page.getByRole("button", { name: /^Corte/ }).click();
  await expect(question(page, "Com quem?")).toBeFocused();
  await expectNoBarriers(page, "Com quem");
  await page.getByRole("button", { name: "Tanto faz" }).click();
  await dayButton(page).click();
  await expect(page.getByRole("group", { name: "Manhã" })).toContainText(/^Manhã09:00.*11:45$/);
  await expect(page.getByRole("group", { name: "Tarde" })).toContainText(/^Tarde12:00.*17:30$/);
  await expectNoBarriers(page, "Dia e hora");
  await time(page, "10:00").click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await expectNoBarriers(page, "Celular");
  const phone = await askCode(page);
  await expectNoBarriers(page, "Código");
  await page.getByRole("button", { name: "Confirmar" }).click();

  // Tudo o que a pessoa precisa saber antes do "sim", inclusive quem atende.
  await expect(question(page, "Tudo certo?")).toBeVisible();
  await expect(line(page, "Serviço")).toHaveText("Corte, 30 min");
  await expect(line(page, "Com quem")).toHaveText(/^(Rita|Nina)$/);
  const host = await line(page, "Com quem").textContent();
  await expect(line(page, "Dia e hora")).toHaveText(/, às 10:00$/);
  await expect(line(page, "Preço")).toHaveText("R$ 50,00");
  await expect(line(page, "Celular")).toHaveText(shown(phone));

  await confirm(page).click();
  await expect(page.getByLabel("Seu nome")).toHaveAccessibleDescription("Informe seu nome.");
  await expectNoBarriers(page, "Resumo, com o nome em falta");
  await page.getByLabel("Seu nome").fill("Bia Prado");
  await confirm(page).click();
  await expect(done(page)).toBeFocused();
  await expect(line(page, "Com quem")).toHaveText(host ?? "");
  await expectNoBarriers(page, "Horário marcado");

  await page.getByRole("link", { name: "Ver seus horários" }).click();
  await expect(page.getByRole("heading", { name: "Seus horários" })).toBeVisible();
  await page.getByRole("button", { name: /^Mudar horário: .*, às 10:00$/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "15:15", exact: true }).click();
  const moving = page.getByRole("dialog", { name: "Mudar para este horário?" });
  await expect(moving).toContainText(/às 10:00.*às 15:15/);
  await expectNoBarriers(page, "Mudar horário");
  await moving.getByRole("button", { name: "Mudar horário" }).click();
  await expect(page.getByText(/^Horário mudado para .*, às 15:15\.$/)).toBeVisible();
  await expectNoBarriers(page, "Seus horários");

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
  await confirm(page).click();
  await expect(question(page, "Que dia e que hora?")).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "não está disponível" })).toBeVisible();
  await expect(time(page, "10:30")).toBeVisible();
  await expect(time(page, "10:00")).toHaveCount(0);

  await time(page, "10:30").click();
  await expect(page.getByLabel("Seu nome")).toHaveValue("Caio");
  await confirm(page).click();
  await expect(done(page)).toBeVisible();
});

test.describe("a resposta do pedido se perdeu no caminho", () => {
  /** Marca às 14h, e a internet cai antes de a página saber que deu certo. */
  async function bookBlindly(page: Page) {
    const business = await createBookableBusiness();
    await openPage(page, business);
    const phone = await reachSummary(page, "14:00");
    await page.getByLabel("Seu nome").fill("Eva");
    await loseAnswer(page, "**/appointments");
    await confirm(page).click();
    await expect(page.getByText(/^Não conseguimos conectar\./)).toBeVisible();
    const { tenantId } = business;
    const booked = () =>
      withDatabase((prisma) => prisma.appointment.count({ where: { tenantId } }));
    expect(await booked()).toBe(1);
    return { business, phone, booked };
  }
  const alreadyBooked = (page: Page) =>
    page.getByText(/^Você já tem um horário marcado aqui: .*, às 14:00\. Este será mais um\./);

  test("tentar de novo não marca duas vezes", async ({ page }) => {
    const { booked } = await bookBlindly(page);
    await confirm(page).click();
    await expect(done(page)).toBeVisible();
    expect(await booked()).toBe(1);
  });

  test("nem corrigindo o nome antes de tentar de novo", async ({ page }) => {
    const { booked } = await bookBlindly(page);
    await page.getByLabel("Seu nome").fill("Eva Lima");
    await confirm(page).click();
    await expect(done(page)).toBeVisible();
    await expect(line(page, "Dia e hora")).toHaveText(/, às 14:00$/);
    expect(await booked()).toBe(1);
  });

  test("nem com a visita vencida entre uma tentativa e outra", async ({ page }) => {
    const { business, phone, booked } = await bookBlindly(page);
    await expireVisits(business);
    await confirm(page).click();
    await expect(question(page, "Confirme seu celular")).toBeVisible();
    await confirmPhone(page, phone);
    await expect(page.getByLabel("Seu nome")).toHaveValue("Eva");
    await confirm(page).click();
    await expect(done(page)).toBeVisible();
    await expect(line(page, "Dia e hora")).toHaveText(/, às 14:00$/);
    expect(await booked()).toBe(1);
  });

  test("quem recomeça e escolhe outra hora lê que já tem uma", async ({ page }) => {
    await bookBlindly(page);
    await page.reload();
    await dayButton(page).click();
    await expect(time(page, "14:30")).toBeVisible();
    await expect(time(page, "14:00")).toHaveCount(0);
    await time(page, "14:30").click();
    await expect(question(page, "Tudo certo?")).toBeVisible();
    await expect(alreadyBooked(page)).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "Ver seus horários" }).click();
    await expect(page.getByRole("button", { name: /^Cancelar: .*, às 14:00$/ })).toBeVisible();
  });

  test("e quem troca a hora sem recarregar também", async ({ page }) => {
    const { booked } = await bookBlindly(page);
    await page.getByRole("button", { name: "Trocar dia e hora" }).click();
    await time(page, "14:30").click();
    await expect(alreadyBooked(page)).toBeVisible();
    // É um recado, e não uma trava: quem quer os dois marca.
    await confirm(page).click();
    await expect(done(page)).toBeVisible();
    expect(await booked()).toBe(2);
  });
});

test("a resposta do código se perdeu: tentar de novo não diz que ele está errado", async ({
  page,
}) => {
  await openPage(page, await createBookableBusiness());
  await dayButton(page).click();
  await time(page, "10:00").click();
  await askCode(page);
  await loseAnswer(page, "**/confirm");
  const check = page.getByRole("button", { name: "Confirmar" });
  await check.click();
  await expect(page.getByText(/^Não conseguimos conectar\./)).toBeVisible();
  await check.click();
  await expect(question(page, "Tudo certo?")).toBeVisible();
});

test("a visita venceu antes do botão: confirma o celular de novo e não perde o que escolheu", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await openPage(page, business);
  const phone = await reachSummary(page, "14:00");
  await page.getByLabel("Seu nome").fill("Eva");

  await expireVisits(business);
  await confirm(page).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await expect(page.getByText("Confirme de novo para marcar.")).toBeVisible();
  await expect(line(page, "Dia e hora")).toHaveText(/, às 14:00$/);

  await confirmPhone(page, phone);
  await expect(page.getByLabel("Seu nome")).toHaveValue("Eva");
  await confirm(page).click();
  await expect(done(page)).toBeVisible();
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
  await confirm(page).click();
  await expect(
    page.getByText("O preço deste serviço mudou. Confira antes de marcar."),
  ).toBeVisible();
  await expect(line(page, "Preço")).toHaveText("R$ 65,00");
  const booked = () => withDatabase((prisma) => prisma.appointment.count({ where: { tenantId } }));
  expect(await booked()).toBe(0);

  await confirm(page).click();
  await expect(done(page)).toBeVisible();
  await expect(line(page, "Preço")).toHaveText("R$ 65,00");
  expect(await booked()).toBe(1);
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
    await confirm(page).click();
    await expect(done(page)).toBeVisible();

    const { tenantId } = business;
    const booked = await withDatabase((prisma) =>
      prisma.appointment.findFirst({ where: { tenantId }, select: { startsAt: true } }),
    );
    expect(booked).toEqual({ startsAt: at(10) });
  });
});
