import { expect, test, type Page } from "@playwright/test";
import { createBookableBusiness, withDatabase } from "./fixtures";
import { signIn } from "./sign-in";

// O mesmo cadastro aberto em duas telas, ou deixado para trás e aberto de novo. Quem salva muda
// só o que mudou, e o que está na tela é o que vale.

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const checkbox = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true });
const textbox = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

async function save(page: Page, name: string, notice: string): Promise<void> {
  await button(page, name).click();
  await expect(page.getByText(notice, { exact: true })).toBeVisible();
}

test("uma tela aberta há tempo não desfaz o que outra mudou no mesmo serviço", async ({
  page,
  context,
}) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"] });
  const service = `/painel/servicos/${business.serviceId}`;
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(service);
  await expect(checkbox(page, "Nina")).toBeChecked();

  const other = await context.newPage();
  await other.goto(`/painel/profissionais/${business.professionalIds[1]}`);
  await checkbox(other, "Corte").uncheck();
  await save(other, "Salvar dados", "Profissional salvo.");
  await other.goto(service);
  await textbox(other, "Nome").fill("Corte clássico");
  await other.getByLabel("Duração", { exact: true }).fill("40");
  await save(other, "Salvar serviço", "Serviço salvo.");

  // Aqui ainda aparecem a Nina, o nome e a duração de antes.
  await textbox(page, "Preço em reais").fill("60");
  await save(page, "Salvar serviço", "Serviço salvo.");
  const isUpToDate = async () => {
    await expect(textbox(page, "Nome")).toHaveValue("Corte clássico");
    await expect(page.getByLabel("Duração", { exact: true })).toHaveValue("40");
    await expect(checkbox(page, "Rita")).toBeChecked();
    await expect(checkbox(page, "Nina")).not.toBeChecked();
  };
  await isUpToDate();
  await page.reload();
  await isUpToDate();
  await expect(textbox(page, "Preço em reais")).toHaveValue("60,00");
});

test("regras e silêncio são de telas diferentes, e uma não desfaz a outra", async ({
  page,
  context,
}) => {
  const business = await createBookableBusiness();
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto("/painel/configuracoes/mensagens");
  await expect(button(page, "Salvar silêncio")).toBeVisible();

  const other = await context.newPage();
  await other.goto("/painel/configuracoes/regras");
  await other.getByLabel("Para cancelar sozinho, avisar com", { exact: true }).fill("5");
  await other
    .getByLabel("Para cancelar sozinho, avisar com, unidade")
    .selectOption({ label: "horas" });
  await save(other, "Salvar regras", "Regras salvas.");

  // O nome da caixa inclui a explicação ao lado dela.
  await page.getByRole("checkbox", { name: /^Segurar as ofertas da lista de espera/ }).check();
  await page.getByLabel("Das", { exact: true }).fill("21:00");
  await save(page, "Salvar silêncio", "Silêncio salvo.");
  await other.reload();
  await expect(other.getByLabel("Para cancelar sozinho, avisar com", { exact: true })).toHaveValue(
    "5",
  );
  await expect(other.getByLabel("Para cancelar sozinho, avisar com, unidade")).toHaveValue("60");
});

test("cada tela tira um assunto do robô: os dois ficam com a equipe", async ({ page, context }) => {
  const business = await createBookableBusiness();
  const robot = "/painel/configuracoes/robo";
  const done = "Robô salvo. Vale a partir da próxima mensagem.";
  // O nome da caixa inclui a explicação embaixo dele.
  const subject = (screen: Page, name: string) =>
    screen.getByRole("checkbox", { name: new RegExp(`^${name}`) });
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(robot);
  await expect(subject(page, "Cancelamento")).toBeChecked();

  const other = await context.newPage();
  await other.goto(robot);
  await subject(other, "Cancelamento").uncheck();
  await save(other, "Salvar robô", done);

  // Aqui o cancelamento ainda aparece marcado.
  await subject(page, "Suporte").uncheck();
  await save(page, "Salvar robô", done);
  await page.reload();
  await expect(subject(page, "Agendamento")).toBeChecked();
  await expect(subject(page, "Cancelamento")).not.toBeChecked();
  await expect(subject(page, "Suporte")).not.toBeChecked();
});

test("voltar a um cadastro mostra como ele está, sem o que mudou por fora nem o que não se salvou", async ({
  page,
}) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"] });
  const { tenantId, serviceId, professionalIds } = business;
  const main = page.getByRole("main");
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");

  // Pelos links da página: digitar o endereço recarregaria tudo.
  await page.goto(`/painel/servicos/${serviceId}`);
  await textbox(page, "Preço em reais").fill("99");
  await checkbox(page, "Rita").uncheck();
  await main.getByRole("link", { name: "Serviços" }).click();
  await expect(page.getByRole("heading", { name: "Serviços", level: 1 })).toBeVisible();
  await withDatabase((prisma) =>
    prisma.professionalService.deleteMany({
      where: { tenantId, serviceId, professionalId: professionalIds[1] },
    }),
  );
  await main.getByRole("link", { name: "Corte" }).click();
  await expect(textbox(page, "Preço em reais")).toHaveValue("50,00");
  await expect(checkbox(page, "Rita")).toBeChecked();
  await expect(checkbox(page, "Nina")).not.toBeChecked();

  await page.goto("/painel/configuracoes/funcionamento");
  const monday = page.getByRole("group", { name: "Segunda-feira" });
  await button(page, "Tirar: Segunda-feira, horário, 09:00 às 18:00").click();
  await expect(monday).toContainText("Fechado");
  await main.getByRole("link", { name: "Configurações" }).click();
  await expect(page.getByRole("heading", { name: "Configurações", level: 1 })).toBeVisible();
  await main.getByRole("link", { name: "Funcionamento" }).click();
  await expect(monday.getByLabel("Segunda-feira, horário, começa às")).toHaveValue("09:00");
});

test("salvar uma parte da página não apaga o que está digitado na outra", async ({ page }) => {
  const business = await createBookableBusiness();
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(`/painel/profissionais/${business.professionalIds[0]}`);
  const start = page.getByLabel("Segunda-feira, turno, começa às");

  await textbox(page, "Nome").fill("Rita Alves");
  await start.fill("10:00");
  await save(page, "Salvar horário", "Horário de trabalho salvo.");
  await expect(textbox(page, "Nome")).toHaveValue("Rita Alves");
  await start.fill("11:00");
  await save(page, "Salvar dados", "Profissional salvo.");
  await expect(start).toHaveValue("11:00");

  await page.reload();
  await expect(textbox(page, "Nome")).toHaveValue("Rita Alves");
  await expect(start).toHaveValue("10:00");
});
