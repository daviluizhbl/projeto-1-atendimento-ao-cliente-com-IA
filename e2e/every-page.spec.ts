import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { instantAt, localDate } from "@/lib/time";
import { DEMO_LOGINS } from "../prisma/seed";
import {
  bookFor,
  callTeam,
  createBookableBusiness,
  EMPTY_BUSINESS_LOGINS,
  TIMEZONE,
  withDatabase,
} from "./fixtures";
import { signIn } from "./sign-in";

// O que vale para toda tela: diz que está carregando, abre, cabe no aparelho e não dá erro.

const SLUG = "barbearia-do-largo";
const NOT_FOUND = "Não encontramos o que você procura";

/** Lidas do disco: uma página nova entra nestes testes sem ninguém se lembrar dela. */
const ROUTES = readdirSync("src/app", { recursive: true, encoding: "utf8" })
  .filter((file) => /(^|\/)page\.tsx$/.test(file))
  .map((file) => `/${file.replace(/\/?page\.tsx$/, "")}`)
  .sort();
const PANEL = ROUTES.filter((route) => route.startsWith("/painel"));
const OUTSIDE = ROUTES.filter((route) => !route.startsWith("/painel"));
/** As demais são só de dono e administração. */
const FOR_THE_WHOLE_TEAM = ["/painel", "/painel/agenda"];

/** Os endereços, com um cadastro de verdade no lugar de cada trecho variável. */
async function fillIn(routes: string[], slug = SLUG): Promise<string[]> {
  const ids = await withDatabase(async (prisma): Promise<Record<string, { id: string }>> => {
    const where = { tenant: { slug } };
    return {
      "/painel/servicos/[id]": await prisma.service.findFirstOrThrow({ where }),
      "/painel/profissionais/[id]": await prisma.professional.findFirstOrThrow({ where }),
      "/painel/clientes/[id]": await prisma.customer.findFirstOrThrow({ where }),
    };
  });
  return routes.map((route) => {
    const path = route.replace("[slug]", slug).replace("[id]", ids[route]?.id ?? "[id]");
    if (path.includes("[")) throw new Error(`Diga aqui que cadastro abrir em ${route}.`);
    return path;
  });
}

/** Guarda o que o navegador reclamou desde a última conferência. */
function watchErrors(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  return () => errors.splice(0);
}

async function expectToFit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toBeVisible();
  await expect(page.getByText(/^Carregando/)).toHaveCount(0);
  await expect.soft(title, path).not.toHaveText(/^Não (encontramos|foi possível)/);
  await expectNoSideScroll(page, path);
}

/** Nem a página nem o diálogo aberto sobre ela rolam de lado. */
async function expectNoSideScroll(page: Page, what: string): Promise<void> {
  const overflow = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll("dialog[open]")].map(
      ({ scrollWidth, clientWidth }) => scrollWidth - clientWidth,
    ),
  );
  expect.soft(Math.max(...overflow), `${what} rola de lado`).toBeLessThanOrEqual(0);
}

test("todas as páginas do painel abrem, cabem na tela e avisam que estão carregando", async ({
  page,
}) => {
  test.slow();
  const takeErrors = watchErrors(page);
  await signIn(page, DEMO_LOGINS.owner);
  await expect(page).toHaveURL("/painel");
  const others = ["/painel/agenda?visao=semana", "/painel/atendimentos?situacao=encerradas"];
  for (const path of [...(await fillIn(PANEL)), ...others]) {
    await expectToFit(page, path);
    expect.soft(takeErrors(), `${path} deu erro no navegador`).toEqual([]);
    // O servidor manda o esqueleto antes dos dados: quem tem internet lenta não vê tela branca.
    const html = await (await page.request.get(path)).text();
    expect.soft(html, `${path} não avisa que está carregando`).toContain("Carregando");
  }
});

test("as páginas de fora do painel também", async ({ page }) => {
  const takeErrors = watchErrors(page);
  for (const path of await fillIn(OUTSIDE)) {
    await expectToFit(page, path);
    expect.soft(takeErrors(), `${path} deu erro no navegador`).toEqual([]);
  }
});

test("nomes compridos, até sem espaço para quebrar, também cabem", async ({ page }) => {
  test.slow();
  const takeErrors = watchErrors(page);
  const { slug, owner, conversationId } = await createWordyBusiness();
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  const others = [
    "/painel/agenda?visao=semana",
    `/painel/atendimentos?conversa=${conversationId}`,
    ...(await fillIn(
      OUTSIDE.filter((route) => route.includes("[slug]")),
      slug,
    )),
  ];
  for (const path of [...(await fillIn(PANEL, slug)), ...others]) {
    await expectToFit(page, path);
    expect.soft(takeErrors(), `${path} deu erro no navegador`).toEqual([]);
  }

  // E o que só aparece depois de um toque.
  const dialog = page.getByRole("dialog");
  await page.goto("/painel");
  await page.getByRole("button", { name: LONG_WORD }).click();
  await expect(dialog.getByRole("button", { name: "Remarcar" })).toBeVisible();
  await expectNoSideScroll(page, "Agendamento aberto");
  await dialog.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(dialog.getByLabel("Serviço")).toBeVisible();
  await expectNoSideScroll(page, "Marcar horário");

  await page.goto(`/agendar/${slug}`);
  await page.getByRole("button", { name: /^Barba/ }).click();
  await page.getByRole("button", { name: /^Nina/ }).click();
  await expect(page.getByRole("heading", { name: "Que dia e que hora?" })).toBeVisible();
  await expectNoSideScroll(page, "Ficha preenchida");
});

test("para quem só atende, página de administração não existe", async ({ page }) => {
  test.slow();
  await signIn(page, DEMO_LOGINS.staff);
  await expect(page).toHaveURL("/painel");
  const forAdmins = PANEL.filter((route) => !FOR_THE_WHOLE_TEAM.includes(route));
  expect(forAdmins.length).toBeGreaterThan(10);
  for (const path of await fillIn(forAdmins)) {
    await page.goto(path);
    await expect.soft(page.getByRole("heading", { level: 1 }), path).toHaveText(NOT_FOUND);
  }
});

test("negócio que está começando: cada tela vazia diz o que falta", async ({ page }) => {
  await signIn(page, EMPTY_BUSINESS_LOGINS.owner);
  await expect(page).toHaveURL("/painel");
  const empty = {
    "/painel/agenda": "Ninguém atende por aqui ainda",
    "/painel/atendimentos": "Nenhuma conversa aberta",
    "/painel/clientes": "Nenhum cliente ainda",
    "/painel/clientes?busca=ninguém": "Ninguém encontrado com “ninguém”",
    "/painel/servicos": "Nenhum serviço em uso",
    "/painel/profissionais": "Ninguém atende ainda",
    "/painel/configuracoes/respostas": "Nenhuma resposta pronta",
    "/painel/configuracoes/situacao": "Nenhum. Está tudo em dia.",
    "/agendar/e2e-vazio": "são marcados direto com o estabelecimento.",
  };
  for (const [path, text] of Object.entries(empty)) {
    await page.goto(path);
    await expect.soft(page.getByText(text), path).toBeVisible();
  }
});

/** Nada na tela pode contar com espaço para quebrar a linha: e-mail e link, por exemplo, não têm. */
const LONG_WORD = "Otorrinolaringologista".repeat(3);
const LONG_EMAIL = `${LONG_WORD.toLowerCase()}@${randomUUID()}.agendaia.test`;

/** Um negócio em que tudo o que se digita foi digitado no tamanho máximo, e sem espaços. */
async function createWordyBusiness() {
  const business = await createBookableBusiness({
    name: LONG_WORD,
    team: [`Rita${LONG_WORD}`, `Nina${LONG_WORD}`],
    services: [`Barba${LONG_WORD}`],
  });
  const { tenantId, professionalIds } = business;
  const today = localDate(new Date(), TIMEZONE);
  const at = (hour: number) => instantAt(today, hour * 60, TIMEZONE);
  await bookFor(business, { startsAt: at(10), customer: LONG_WORD });
  const link = `https://exemplo.test/${LONG_WORD.repeat(3)}`;
  const conversationId = await callTeam(business, {
    customer: LONG_EMAIL,
    text: link,
    draft: link,
  });
  await withDatabase(async (prisma) => {
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { address: LONG_WORD.repeat(3), paymentMethods: LONG_WORD.repeat(3) },
    });
    await prisma.service.updateMany({ where: { tenantId }, data: { description: link } });
    await prisma.timeBlock.createMany({
      data: professionalIds.map((professionalId) => ({
        ...{ tenantId, professionalId, startsAt: at(14), endsAt: at(15), reason: link },
      })),
    });
    await prisma.professionalBreak.createMany({
      data: professionalIds.map((professionalId) => ({
        ...{ tenantId, professionalId, weekday: 1, startMinute: 720, endMinute: 780 },
        label: LONG_WORD.slice(0, 60),
      })),
    });
    await prisma.businessClosure.create({
      data: { tenantId, date: new Date("2099-12-25"), kind: "holiday", name: LONG_WORD },
    });
    await prisma.readyAnswer.create({
      data: { tenantId, title: LONG_WORD, keywords: [LONG_WORD.toLowerCase()], answer: link },
    });
    await prisma.memberInvite.create({
      data: { tenantId, email: LONG_EMAIL, role: "admin", expiresAt: at(24 * 3) },
    });
    await prisma.user.create({
      data: {
        ...{ email: `x${LONG_EMAIL}`, name: LONG_WORD, passwordHash: "-" },
        memberships: { create: { tenantId, role: "admin" } },
      },
    });
    const { id: appointmentId } = await prisma.appointment.findFirstOrThrow({
      where: { tenantId },
    });
    await prisma.outboxEvent.create({
      data: {
        ...{ tenantId, type: "appointment.changed", dedupeKey: randomUUID(), status: "dead" },
        payload: { appointmentId, change: "cancelled" },
        lastError: "meta_131026",
      },
    });
  });
  return { ...business, conversationId };
}
