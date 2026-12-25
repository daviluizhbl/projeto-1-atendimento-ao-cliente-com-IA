import { expect, test } from "@playwright/test";
import { DEMO_LOGINS } from "../prisma/seed";
import {
  createBookableBusiness,
  createBrokenBusiness,
  EARLY_SERVICE,
  EMPTY_BUSINESS_LOGINS,
  moveTo,
  TIMEZONE,
} from "./fixtures";
import { signIn } from "./sign-in";

test("a dona vê o negócio, a própria conta e os horários de todos", async ({ page }) => {
  await signIn(page, DEMO_LOGINS.owner);

  const header = page.getByRole("banner");
  await expect(header).toContainText("Barbearia do Largo");
  await expect(header).toContainText("Marina Duarte · Dono(a)");

  const agenda = page.getByRole("list", { name: "Agenda de hoje", exact: true });
  const rowOf = (customer: string) => agenda.getByRole("listitem").filter({ hasText: customer });
  for (const professional of ["Rafael", "Diego"]) {
    const row = rowOf(`Cliente do ${professional}`);
    await expect(row).toContainText("06:00");
    await expect(row).toContainText("até 06:30");
    await expect(row).toContainText(EARLY_SERVICE);
    await expect(row).toContainText(professional === "Rafael" ? "Rafael Costa" : "Diego Martins");
  }
});

test("quem só atende vê só os próprios horários, cada um com a situação escrita", async ({
  page,
}) => {
  await signIn(page, DEMO_LOGINS.staff);

  await expect(page.getByRole("banner")).toContainText("Rafael Costa · Equipe");
  const agenda = page.getByRole("list", { name: "Sua agenda de hoje" });
  const rows = agenda.getByRole("listitem").filter({ hasText: EARLY_SERVICE });
  await expect(rows).toHaveText([
    /^06:00.*Cliente do Rafael.*Confirmado$/,
    /^06:30.*Cliente a confirmar.*A confirmar$/,
    /^07:00.*Cliente atendido.*Concluído$/,
    /^07:30.*Cliente que faltou.*Faltou$/,
    /^08:00.*Cliente sem nome.*Cancelado$/,
  ]);
  await expect(page.getByText("Cliente do Diego")).toHaveCount(0);
});

test("quem atende e tem permissão vê também os horários dos outros", async ({ page }) => {
  await signIn(page, DEMO_LOGINS.staffWhoSeesAll);

  const agenda = page.getByRole("list", { name: "Agenda de hoje", exact: true });
  await expect(agenda).toContainText("Cliente do Diego");
  await expect(agenda).toContainText("Cliente do Rafael");
});

test("sair encerra a sessão no servidor, não só neste navegador", async ({ page, context }) => {
  await signIn(page, DEMO_LOGINS.staffWhoSeesAll);
  await expect(page.getByRole("heading", { name: "Agenda de hoje" })).toBeVisible();
  const cookies = await context.cookies();

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/login");

  // Quem tivesse copiado o cookie também ficaria de fora.
  await context.addCookies(cookies);
  await page.goto("/painel");
  await expect(page).toHaveURL("/login");
});

test("negócio sem horários hoje mostra o aviso de agenda vazia", async ({ page }) => {
  await signIn(page, EMPTY_BUSINESS_LOGINS.owner);
  await expect(
    page.getByRole("heading", { name: "Nenhum horário marcado para hoje" }),
  ).toBeVisible();
});

test("conta de equipe sem profissional ligado explica o que falta", async ({ page }) => {
  await signIn(page, EMPTY_BUSINESS_LOGINS.unlinkedStaff);
  await expect(
    page.getByRole("heading", { name: "Sua conta ainda não está ligada a uma agenda" }),
  ).toBeVisible();
});

test("painel que quebra no servidor mostra a tela de erro, e tentar de novo o traz de volta", async ({
  page,
}) => {
  const business = await createBrokenBusiness();
  await signIn(page, business.login);
  await expect(
    page.getByRole("heading", { name: "Não foi possível abrir esta página" }),
  ).toBeVisible();

  await business.repair();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("heading", { name: "Agenda de hoje" })).toBeVisible();
});

test("a página pública que quebra também, sem mandar o cliente para o painel", async ({ page }) => {
  const business = await createBookableBusiness();
  await moveTo(business, "Fuso/Inexistente");
  await page.goto(`/agendar/${business.slug}`);
  const problem = page.getByRole("heading", { name: "Não foi possível abrir esta página" });
  await expect(problem).toBeFocused();
  await expect(page.getByRole("link")).toHaveCount(0);

  await moveTo(business, TIMEZONE);
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("heading", { name: "Que dia e que hora?" })).toBeVisible();
});

test("endereço que não existe responde 404 e aponta para o painel", async ({ page }) => {
  const response = await page.goto("/nao-existe");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Página não encontrada" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir para o painel" })).toHaveAttribute(
    "href",
    "/painel",
  );
});
