import { randomInt } from "node:crypto";
import { expect, test as base, type Page } from "@playwright/test";
import { instantAt } from "@/lib/time";
import { DAY, knowCode, TIMEZONE, withDatabase, type BookableBusiness } from "./fixtures";
import { newAddress } from "./network";

// Quem chega pelo link público: o que essa pessoa vê, toca e digita.

export const test = base.extend({
  extraHTTPHeaders: async ({}, provide) => provide(newAddress()),
});

const CODE = "123456";
export const at = (hour: number) => instantAt(DAY, hour * 60, TIMEZONE);
export const question = (page: Page, name: string) => page.getByRole("heading", { name });
/** Os 14 dias que a página mostra, a começar de hoje. */
export const dayButtons = (page: Page) =>
  page.getByRole("group", { name: "Dia", exact: true }).getByRole("button");
export const dayButton = (page: Page) => dayButtons(page).nth(2);
export const time = (page: Page, clock: string) =>
  page.getByRole("button", { name: clock, exact: true });
/** O "sim" ao resumo. */
export const confirm = (page: Page) => page.getByRole("button", { name: "Marcar horário" });
export const done = (page: Page) => page.getByRole("heading", { name: "Horário marcado" });
/** O valor de uma linha da ficha. */
export const line = (page: Page, label: string) =>
  page.locator("dl > div").filter({ hasText: label }).locator("dd").first();

const newPhone = () => `119${randomInt(60_000_000, 99_999_999)}`;
/** Como a página escreve o número que a pessoa digitou. */
export const shown = (phone: string) => `(11) 9${phone.slice(3, 7)}-${phone.slice(7)}`;

/** Pede o código, que chega com um valor conhecido. */
export async function askCode(page: Page, phone = newPhone()): Promise<string> {
  await page.getByRole("textbox", { name: "Celular com DDD" }).fill(phone);
  const sent = page.waitForResponse((response) => response.url().endsWith("/verifications"));
  await page.getByRole("button", { name: "Receber código" }).click();
  await knowCode((await (await sent).json()).id, CODE);
  await page.getByRole("textbox", { name: "Código" }).fill(CODE);
  return phone;
}

/** Pede o código e o digita, como quem o recebeu no WhatsApp. */
export async function confirmPhone(page: Page, phone?: string): Promise<string> {
  const asked = await askCode(page, phone);
  await page.getByRole("button", { name: "Confirmar" }).click();
  return asked;
}

/** Com um serviço e uma profissional só, a primeira pergunta já é o dia. */
export async function openPage(page: Page, { slug }: BookableBusiness): Promise<void> {
  await page.goto(`/agendar/${slug}`);
  await expect(question(page, "Que dia e que hora?")).toBeVisible();
}

export async function reachSummary(page: Page, clock: string, phone?: string): Promise<string> {
  await dayButton(page).click();
  await time(page, clock).click();
  await expect(question(page, "Confirme seu celular")).toBeVisible();
  const confirmed = await confirmPhone(page, phone);
  await expect(question(page, "Tudo certo?")).toBeVisible();
  return confirmed;
}

/** Passa a hora que dura a confirmação do celular. */
export const expireVisits = ({ tenantId }: BookableBusiness) =>
  withDatabase((prisma) =>
    prisma.phoneVerification.updateMany({
      where: { tenantId },
      data: { sessionExpiresAt: new Date() },
    }),
  );
