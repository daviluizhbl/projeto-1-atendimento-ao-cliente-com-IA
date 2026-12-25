import { readdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_LOGINS } from "../prisma/seed";
import { EMPTY_BUSINESS_LOGINS, withDatabase } from "./fixtures";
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
async function fillIn(routes: string[]): Promise<string[]> {
  const ids = await withDatabase(async (prisma): Promise<Record<string, { id: string }>> => {
    const where = { tenant: { slug: SLUG } };
    return {
      "/painel/servicos/[id]": await prisma.service.findFirstOrThrow({ where }),
      "/painel/profissionais/[id]": await prisma.professional.findFirstOrThrow({ where }),
      "/painel/clientes/[id]": await prisma.customer.findFirstOrThrow({ where }),
    };
  });
  return routes.map((route) => {
    const path = route.replace("[slug]", SLUG).replace("[id]", ids[route]?.id ?? "[id]");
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
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect.soft(overflow, `${path} rola de lado`).toBeLessThanOrEqual(0);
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
