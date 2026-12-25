import { expect, test, type Page } from "@playwright/test";
import { DEMO_LOGINS } from "../prisma/seed";
import { EMPTY_BUSINESS_LOGINS } from "./fixtures";
import { signIn } from "./sign-in";

// O que vale para toda tela: diz que está carregando, abre, cabe no aparelho e não dá erro.

const SETTINGS = [
  "negocio",
  "funcionamento",
  "regras",
  "mensagens",
  "robo",
  "respostas",
  "equipe",
  "situacao",
];
const PANEL = [
  "/painel",
  "/painel/agenda",
  "/painel/agenda?visao=semana",
  "/painel/atendimentos",
  "/painel/atendimentos?situacao=encerradas",
  "/painel/clientes",
  "/painel/servicos",
  "/painel/servicos/novo",
  "/painel/profissionais",
  "/painel/profissionais/novo",
  "/painel/configuracoes",
  ...SETTINGS.map((section) => `/painel/configuracoes/${section}`),
];
const OPEN = [
  "/agendar/barbearia-do-largo",
  "/agendar/barbearia-do-largo/horarios",
  "/esqueci-a-senha",
  "/redefinir-senha",
  "/convite",
];

/** Guarda o que o navegador reclamou desde a última conferência. */
function watchErrors(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  return () => errors.splice(0);
}

async function expectToFit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(/^Carregando/)).toHaveCount(0);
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
  for (const path of PANEL) {
    await expectToFit(page, path);
    expect.soft(takeErrors(), `${path} deu erro no navegador`).toEqual([]);
    // O servidor manda o esqueleto antes dos dados: quem tem internet lenta não vê tela branca.
    const html = await (await page.request.get(path)).text();
    expect.soft(html, `${path} não avisa que está carregando`).toContain("Carregando");
  }
});

test("as páginas de fora do painel também", async ({ page }) => {
  const takeErrors = watchErrors(page);
  for (const path of OPEN) {
    await expectToFit(page, path);
    expect.soft(takeErrors(), `${path} deu erro no navegador`).toEqual([]);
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
