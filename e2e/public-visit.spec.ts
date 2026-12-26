import { expect, type Page } from "@playwright/test";
import { createBookableBusiness, moveTo, type BookableBusiness } from "./fixtures";
import {
  askCode,
  confirm,
  confirmPhone,
  dayButton,
  dayButtons,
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

// O aparelho pode ser emprestado, e a página pode ficar aberta de um dia para o outro. O que é de
// uma pessoa não fica para a próxima, e o que está na tela é o que vale agora.

const header = (page: Page, name: string) =>
  page.getByRole("banner").getByRole("link", { name, exact: true });
const leave = (page: Page) => page.getByRole("button", { name: "Não é você?" });
const phoneField = (page: Page) => page.getByRole("textbox", { name: "Celular com DDD" });

/** Um horário marcado pela página, do começo ao fim. */
async function book(page: Page, business: BookableBusiness): Promise<string> {
  await openPage(page, business);
  const phone = await reachSummary(page, "12:00");
  await page.getByLabel("Seu nome").fill("Quem estava antes");
  await confirm(page).click();
  await expect(done(page)).toBeVisible();
  return phone;
}

test("'Não é você?' encerra a visita: quem pega o aparelho depois começa do zero", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await openPage(page, business);
  const phone = shown(await reachSummary(page, "12:00"));
  await page.getByLabel("Seu nome").fill("Quem estava antes");

  await header(page, "Seus horários").click();
  await expect(page.getByText(`Marcados com o celular ${phone}.`)).toBeVisible();
  await leave(page).click();
  await expect(phoneField(page)).toBeVisible();
  await expect(page.getByText(phone)).toHaveCount(0);

  await header(page, "Marcar horário").click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await reachSummary(page, "11:00");
  await expect(page.getByLabel("Seu nome")).toHaveValue("");

  // Pela ficha, ficam as escolhas de quem está com o aparelho, e sai o que é de outra pessoa.
  await page.getByLabel("Seu nome").fill("Quem estava antes");
  await leave(page).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await expect(line(page, "Dia e hora")).toHaveText(/às 11:00$/);
  await confirmPhone(page);
  await expect(page.getByLabel("Seu nome")).toHaveValue("");
});

test("depois de marcar em um aparelho emprestado, dá para sair dali mesmo", async ({ page }) => {
  const phone = shown(await book(page, await createBookableBusiness()));
  // É para este número que vão os lembretes: a pessoa confere antes de ir embora.
  await expect(line(page, "Celular")).toHaveText(phone);

  await leave(page).click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await expect(page.getByText(phone)).toHaveCount(0);
  await header(page, "Seus horários").click();
  await expect(phoneField(page)).toBeVisible();
});

test("saindo pela ficha, a outra página também esquece a pessoa", async ({ page }) => {
  const business = await createBookableBusiness();
  const typed = await book(page, business);
  const phone = shown(typed);

  // Ela viu os horários dela, e o navegador guarda essa página.
  await header(page, "Seus horários").click();
  await expect(page.getByText(`Marcados com o celular ${phone}.`)).toBeVisible();
  await header(page, "Marcar horário").click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await dayButton(page).click();
  await time(page, "12:30").click();
  const glimpses = await watchFor(page, phone);
  await leave(page).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();

  // Nem por um instante: quem volta logo depois não pode ler o que era dela.
  const before = await glimpses();
  await page.goBack();
  await expect(question(page, "Seus horários")).toBeVisible();
  await expect(phoneField(page)).toBeVisible();
  await header(page, "Marcar horário").click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await header(page, "Seus horários").click();
  await expect(phoneField(page)).toBeVisible();
  expect(await glimpses()).toBe(before);
});

test("o aviso do que se fez em uma página não reaparece quando se volta a ela", async ({
  page,
}) => {
  await book(page, await createBookableBusiness());
  await header(page, "Seus horários").click();
  await page.getByRole("button", { name: /^Mudar horário: / }).click();
  await page.getByRole("dialog").getByRole("button", { name: "15:15", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Mudar horário" }).click();
  const moved = page.getByText(/^Horário mudado para .*, às 15:15\.$/);
  await expect(moved).toBeVisible();

  await header(page, "Marcar horário").click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await header(page, "Seus horários").click();
  await expect(page.getByRole("button", { name: /^Mudar horário: .*, às 15:15$/ })).toBeVisible();
  await expect(moved).toHaveCount(0);
});

test("o número de quem pediu o código e desistiu não fica para a próxima pessoa", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await page.goto(`/agendar/${business.slug}/horarios`);
  const typed = await askCode(page);
  await expect(page.getByText(shown(typed))).toBeVisible();

  await header(page, "Marcar horário").click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await header(page, "Seus horários").click();
  await expect(phoneField(page)).toHaveValue("");
  await expect(page.getByText(shown(typed))).toHaveCount(0);
});

test("a visita venceu e quem confirma é outra pessoa: o nome digitado não passa para ela", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await openPage(page, business);
  await reachSummary(page, "12:00");
  const name = page.getByLabel("Seu nome");
  await name.fill("Quem estava antes");
  await expireVisits(business);
  await confirm(page).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  await confirmPhone(page);
  await expect(question(page, "Tudo certo?")).toBeVisible();
  await expect(name).toHaveValue("");
});

test("a visita vence com a página aberta: o que era da pessoa sai da tela sozinho", async ({
  page,
}) => {
  await page.clock.install();
  const business = await createBookableBusiness();
  const phone = shown(await book(page, business));
  await header(page, "Seus horários").click();
  await expect(page.getByText(`Marcados com o celular ${phone}.`)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cancelar: / })).toBeVisible();
  const glimpses = await watchFor(page, phone);

  await expireVisits(business);
  await page.clock.fastForward("59:00");
  await expect(page.getByText(`Marcados com o celular ${phone}.`)).toBeVisible();
  await page.clock.fastForward("01:30");
  await expect(phoneField(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cancelar: / })).toHaveCount(0);

  // Nem na página de marcar, que o navegador guardou com o número dela.
  const before = await glimpses();
  await header(page, "Marcar horário").click();
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
  await dayButton(page).click();
  await time(page, "12:30").click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  expect(await glimpses()).toBe(before);
});

test("página aberta de um dia para o outro: 'hoje' é hoje", async ({ page }) => {
  await page.clock.install();
  const business = await createBookableBusiness();
  await moveTo(business, "Pacific/Pago_Pago");
  await openPage(page, business);
  const first = dayButtons(page).first();
  await expect(first).toHaveAccessibleName(/^Hoje, /);
  const yesterday = await first.getAttribute("aria-label");

  await moveTo(business, "Pacific/Kiritimati");
  await page.clock.fastForward("24:00:00");
  await expect(first).not.toHaveAccessibleName(yesterday ?? "");
  await expect(first).toHaveAccessibleName(/^Hoje, /);
  await expect(dayButtons(page)).toHaveCount(14);
  await expect(page.getByRole("button", { name: "Dias anteriores" })).toBeDisabled();
});

/** Conta em quantos quadros o texto esteve à vista. Começa com ele na tela, para provar que vê. */
async function watchFor(page: Page, text: string): Promise<() => Promise<number>> {
  await page.evaluate((wanted) => {
    const seen = window as unknown as { glimpses: number };
    seen.glimpses = 0;
    const look = () => {
      if (document.body.innerText.includes(wanted)) seen.glimpses += 1;
      requestAnimationFrame(look);
    };
    look();
  }, text);
  const glimpses = () => page.evaluate(() => (window as unknown as { glimpses: number }).glimpses);
  expect(await glimpses()).toBeGreaterThan(0);
  return glimpses;
}
