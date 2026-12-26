import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { formatDate } from "@/lib/format";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { expectNoBarriers } from "./barriers";
import { bookFor, callTeam, createBookableBusiness, DAY, TIMEZONE, withDatabase } from "./fixtures";
import { hold } from "./network";
import { signIn } from "./sign-in";

// Quem administra o negócio mudando os cadastros e as regras. O que se confere aqui é o que só a
// tela mostra: que salvou, que continua lá ao recarregar e que chega ao cliente.

async function open(page: Page, owner: string, path: string): Promise<void> {
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(path);
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** A unidade de um prazo, em minutos. */
const HOURS = "60";
/** O aviso de que deu certo, no canto da tela. */
const notice = (page: Page, text: string) => page.getByText(text, { exact: true });
/** Quem ficou marcado onde não seria mais atendido. */
const affected = (page: Page) => page.getByRole("list", { name: "Horários atingidos" });

test("serviço novo aparece com preço para o cliente, e fora de uso some", async ({ page }) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/servicos/novo");
  await button(page, "Criar serviço").click();
  await expect(page.getByLabel("Nome", { exact: true })).toHaveAccessibleDescription(
    "Preencha este campo.",
  );

  await page.getByLabel("Nome", { exact: true }).fill("Barba");
  await page.getByLabel("Duração", { exact: true }).fill("45");
  await page.getByLabel("Preço em reais").fill("35,50");
  await button(page, "Criar serviço").click();
  await expect(page).toHaveURL("/painel/servicos");
  await expect(page.getByRole("listitem").filter({ hasText: "Barba" })).toContainText(
    /45 min · Rita.*R\$\s35,50/,
  );

  await page.goto(`/agendar/${business.slug}`);
  await expect(page.getByRole("button", { name: /^Barba/ })).toContainText(/R\$\s35,50/);

  await page.goto("/painel/servicos");
  await page.getByRole("link", { name: "Barba" }).click();
  await page.getByLabel("Em uso").uncheck();
  await button(page, "Salvar serviço").click();
  await expect(notice(page, "Serviço salvo.")).toBeVisible();
  // Com um serviço só, a página pública nem pergunta qual.
  await page.goto(`/agendar/${business.slug}`);
  await expect(page.getByRole("heading", { name: "Que dia e que hora?" })).toBeVisible();
  await expect(page.getByText("Barba")).toHaveCount(0);
});

test("horário de trabalho: nada é gravado antes de 'Salvar horário'", async ({ page }) => {
  const business = await createBookableBusiness();
  const [professionalId] = business.professionalIds;
  await open(page, business.owner, `/painel/profissionais/${professionalId}`);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET") writes.push(new URL(request.url()).pathname);
  });

  await button(page, "Tirar: Segunda-feira, turno, 09:00 às 18:00").click();
  await expect(page.getByRole("group", { name: "Segunda-feira" })).toContainText("Não atende");
  await button(page, "Acrescentar turno: segunda-feira").click();
  const ends = page.getByLabel("Segunda-feira, turno, termina às");
  await ends.fill("");
  await button(page, "Salvar horário").click();
  await expect(page.getByText("Preencha o começo e o fim de cada horário.")).toBeVisible();
  await ends.fill("13:00");
  await button(page, "Acrescentar pausa: segunda-feira").click();
  await page.getByLabel("Segunda-feira, pausa, nome").fill("Café");
  await page.getByLabel("Segunda-feira, pausa, começa às").fill("10:00");
  await page.getByLabel("Segunda-feira, pausa, termina às").fill("10:15");
  expect(writes).toEqual([]);

  await button(page, "Salvar horário").click();
  await expect(notice(page, "Horário de trabalho salvo.")).toBeVisible();
  expect(writes).toEqual([`/api/professionals/${professionalId}/schedule`]);

  await page.reload();
  await expect(ends).toHaveValue("13:00");
  await expect(page.getByLabel("Segunda-feira, pausa, nome")).toHaveValue("Café");
  await expect(page.getByLabel("Terça-feira, turno, termina às")).toHaveValue("18:00");

  await button(page, "Repetir segunda-feira nos outros dias").click();
  await expect(page.getByLabel("Domingo, turno, termina às")).toHaveValue("13:00");
  await expect(page.getByLabel("Domingo, pausa, nome")).toHaveValue("Café");
});

test("fechar um dia mostra quem estava marcado e tira o dia da página pública", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await bookFor(business, { startsAt: instantAt(DAY, 600, TIMEZONE), customer: "Duda" });
  await open(page, business.owner, "/painel/configuracoes/funcionamento");

  const closed = page.getByRole("list", { name: "Próximos dias fechados" });
  const close = async (date: string, name: string) => {
    await page.getByLabel("Dia", { exact: true }).fill(date);
    await page.getByLabel("Nome", { exact: true }).fill(name);
    await button(page, "Fechar este dia").click();
    await expect(closed).toContainText(name);
    await expect(page.getByLabel("Nome", { exact: true })).toHaveValue("");
  };
  await close(DAY, "Festa da cidade");
  await expect(notice(page, "Dia fechado. Ninguém marca nele.")).toBeVisible();
  await expect(page.getByRole("paragraph").filter({ hasText: "Há horários" })).toBeFocused();

  // Fechar também o dia seguinte não faz esquecer quem ficou de fora do primeiro.
  const duda = affected(page).getByRole("button", { name: /^Duda/ });
  await close(addDaysToDate(DAY, 1), "Emenda");
  await expect(button(page, "Fechar este dia")).toBeFocused();

  // Quem ficou de fora se resolve ali mesmo, sem sair da página.
  await duda.click();
  const details = page.getByRole("dialog");
  await details.getByRole("button", { name: "Cancelar horário" }).click();
  await details.getByRole("button", { name: "Cancelar horário" }).click();
  await expect(notice(page, "Horário cancelado: Duda.")).toBeVisible();
  await expect(duda).toHaveText(/Resolvido/);
  await expect(page).toHaveURL("/painel/configuracoes/funcionamento");

  // Aberto de novo, o dia não tem mais ninguém de fora.
  await button(page, `Voltar a abrir em ${formatDate(DAY, "short")}`).click();
  await expect(closed).not.toContainText("Festa da cidade");
  await expect(affected(page)).toHaveCount(0);

  await page.goto(`/agendar/${business.slug}`);
  const days = page.getByRole("group", { name: "Dia", exact: true }).getByRole("button");
  await expect(days.nth(2)).toBeEnabled();
  await expect(days.nth(3)).toBeDisabled();
  await expect(days.nth(4)).toBeEnabled();
});

test("toda mudança que deixa alguém de fora diz quem ficou, na própria tela", async ({ page }) => {
  test.slow();
  const business = await createBookableBusiness();
  const { serviceId, professionalIds } = business;
  await bookFor(business, { startsAt: instantAt(DAY, 540, TIMEZONE), customer: "Duda" });
  await open(page, business.owner, "/painel");
  const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" });
  const removeDay = (noun: string) => () =>
    page
      .getByRole("button", {
        name: new RegExp(`^Tirar: ${weekday.format(new Date(DAY))}, ${noun}`, "i"),
      })
      .click();
  const takeOutOfUse = () => page.getByLabel("Em uso").uncheck();

  const professional = `/painel/profissionais/${professionalIds[0]}`;
  const changes = [
    [professional, removeDay("turno"), "Salvar horário", "fora do novo expediente"],
    [
      "/painel/configuracoes/funcionamento",
      removeDay("horário"),
      "Salvar funcionamento",
      "fora do novo funcionamento",
    ],
    [
      "/painel/configuracoes/negocio",
      () => page.getByLabel("Fuso horário").selectOption("America/Rio_Branco"),
      "Salvar dados",
      "Com o fuso novo",
    ],
    [`/painel/servicos/${serviceId}`, takeOutOfUse, "Salvar serviço", "deste serviço"],
    [professional, takeOutOfUse, "Salvar dados", "com esta pessoa"],
  ] as const;
  for (const [path, change, save, reason] of changes) {
    await page.goto(path);
    await expect(button(page, save)).toBeVisible();
    await expect(affected(page)).toHaveCount(0);
    await change();
    await button(page, save).click();
    await expect(affected(page)).toContainText("Duda");
    // A lista nasce longe do botão, que fica no pé da página: a tela e o foco vão até ela.
    const explanation = page.getByRole("paragraph").filter({ hasText: reason });
    await expect(explanation).toBeFocused();
    await expect(explanation).toBeInViewport({ ratio: 0.99 });
    await expectNoBarriers(page, `${path}, com alguém de fora`);
  }
});

test("link novo: o antigo continua levando à página, inclusive a dos horários", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const slug = `novo-${randomUUID().slice(0, 8)}`;
  await open(page, business.owner, "/painel/configuracoes/negocio");
  await page.getByLabel("Final do link").fill("Com Espaço");
  await button(page, "Trocar link").click();
  await expect(page.getByLabel("Final do link")).toHaveAttribute("aria-invalid", "true");
  await page.getByLabel("Final do link").fill(slug);
  await button(page, "Trocar link").click();
  await expect(notice(page, "Link trocado. O antigo leva ao novo.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Abrir" })).toHaveAttribute(
    "href",
    new RegExp(`/agendar/${slug}$`),
  );

  await page.goto(`/agendar/${business.slug}`);
  await page.waitForURL(`/agendar/${slug}`);
  await page.goto(`/agendar/${business.slug}/horarios`);
  await page.waitForURL(`/agendar/${slug}/horarios`);
  await expect(page.getByRole("heading", { name: "Seus horários" })).toBeVisible();
});

test("regras, lembretes e robô continuam como foram salvos", async ({ page }) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/configuracoes/regras");
  await page.getByLabel("Os horários começam a cada").selectOption("30 min");
  await page.getByLabel("Para cancelar sozinho, avisar com", { exact: true }).fill("3");
  await page
    .getByLabel("Para cancelar sozinho, avisar com, unidade")
    .selectOption({ label: "horas" });
  await button(page, "Salvar regras").click();
  await expect(notice(page, "Regras salvas.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Os horários começam a cada")).toHaveValue("30");
  await expect(page.getByLabel("Para cancelar sozinho, avisar com", { exact: true })).toHaveValue(
    "3",
  );
  await expect(page.getByLabel("Para cancelar sozinho, avisar com, unidade")).toHaveValue(HOURS);

  await page.goto("/painel/configuracoes/mensagens");
  await button(page, "Outro lembrete").click();
  await page.getByLabel("Quanto antes", { exact: true }).last().fill("2");
  await page.getByLabel("Quanto antes, unidade").last().selectOption({ label: "horas" });
  await button(page, "Salvar lembretes").click();
  await expect(notice(page, "Lembretes salvos.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Quanto antes", { exact: true })).toHaveValue("2");
  await expect(page.getByLabel("Quanto antes, unidade")).toHaveValue(HOURS);

  await page.goto("/painel/configuracoes/robo");
  await page.getByLabel("Nome do assistente").fill("Nina");
  // Cobrança e reclamação são sempre da equipe: a tela não promete deixá-las com o robô.
  const subjects = page.getByRole("group", { name: "O que ele resolve sozinho" });
  await expect(subjects.getByRole("checkbox")).toHaveCount(3);
  await page.getByLabel("Cancelamento").uncheck();
  await page.getByLabel("Segue sozinho a partir de (%)").fill("140");
  await button(page, "Salvar robô").click();
  await expect(page.getByText("Use um número de 0 a 100.")).toBeVisible();
  await page.getByLabel("Segue sozinho a partir de (%)").fill("90");
  await button(page, "Salvar robô").click();
  await expect(notice(page, "Robô salvo. Vale a partir da próxima mensagem.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Nome do assistente")).toHaveValue("Nina");
  await expect(page.getByLabel("Cancelamento")).not.toBeChecked();
  await expect(page.getByLabel("Agendamento")).toBeChecked();
  await expect(page.getByLabel("Segue sozinho a partir de (%)")).toHaveValue("90");
});

test("mensagens pagas: o limite do dia acaba, e o painel e a página pública dizem", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/configuracoes/mensagens");
  await expect(page.getByText("Hoje: 0 de 500.")).toBeVisible();
  const limit = page.getByLabel("Mensagens pagas por dia, no máximo");
  await limit.fill("20");
  await button(page, "Salvar limite").click();
  await expect(notice(page, "Limite salvo.")).toBeVisible();
  await expect(page.getByText("Hoje: 0 de 20.")).toBeVisible();

  const { tenantId, slug } = business;
  const day = new Date(localDate(new Date(), TIMEZONE));
  const spend = (sent: number, codes: number) =>
    withDatabase((prisma) =>
      prisma.dailyMessages.upsert({
        where: { tenantId_day: { tenantId, day } },
        create: { tenantId, day, sent, codes },
        update: { sent, codes },
      }),
    );
  await spend(10, 10);
  await page.reload();
  await expect(page.getByText("Hoje: 10 de 20, sendo 10 códigos da página pública.")).toBeVisible();
  await expect(page.getByText(/^Os códigos de hoje acabaram/)).toBeVisible();
  await expect(page.getByText(/^Os lembretes e avisos continuam saindo/)).toBeVisible();
  const alerts = page.getByRole("status").filter({ hasText: "acabaram" });
  await expect(alerts).toContainText("Os códigos da página pública acabaram por hoje.");
  await expectNoBarriers(page, "Códigos do dia esgotados");

  await page.goto(`/agendar/${slug}/horarios`);
  await page.getByLabel("Celular com DDD").fill("(11) 98765-4321");
  await button(page, "Receber código").click();
  await expect(page.getByRole("alert").filter({ hasText: "Por hoje" })).toHaveText(
    "Por hoje não conseguimos mandar mais códigos. Tente amanhã ou fale direto com o negócio.",
  );

  await spend(20, 10);
  await page.goto("/painel");
  await expect(alerts).toContainText("As mensagens pagas de hoje acabaram.");
  await alerts.getByRole("link", { name: "Ver o limite" }).click();
  await expect(page.getByText(/^O limite de hoje acabou/)).toBeVisible();
  await limit.fill("40");
  await button(page, "Salvar limite").click();
  await expect(alerts).toHaveCount(0);
});

test("resposta pronta: escreve, corrige e apaga", async ({ page }) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/configuracoes/respostas");
  await button(page, "Nova resposta").click();
  await expectNoBarriers(page, "Nova resposta");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Assunto").fill("Estacionamento");
  await dialog.getByLabel("Palavras que o cliente usa").fill("estacionar, vaga de carro");
  await dialog.getByLabel("Resposta", { exact: true }).fill("Temos convênio na rua de trás.");
  await button(page, "Salvar resposta").click();
  await expect(notice(page, "Resposta salva.")).toBeVisible();

  const answers = page.getByRole("list", { name: "Respostas prontas" });
  await answers.getByRole("button", { name: /Estacionamento/ }).click();
  await dialog.getByLabel("Resposta", { exact: true }).fill("Temos duas vagas na porta.");
  await button(page, "Salvar resposta").click();
  await expect(answers).toContainText("Temos duas vagas na porta.");

  // Um toque só não apaga, e desistir volta para onde estava, com o que foi digitado.
  await answers.getByRole("button", { name: /Estacionamento/ }).click();
  await dialog.getByLabel("Resposta", { exact: true }).fill("Uma vaga só.");
  await button(page, "Apagar esta resposta").click();
  const question = page.getByRole("dialog", { name: "Apagar esta resposta?" });
  await expectNoBarriers(page, "Apagar a resposta");
  await question.getByRole("button", { name: "Voltar" }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog.getByLabel("Resposta", { exact: true })).toHaveValue("Uma vaga só.");
  await button(page, "Apagar esta resposta").click();
  await question.getByRole("button", { name: "Apagar", exact: true }).click();
  await expect(page.getByText("Nenhuma resposta pronta")).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("o que demora a salvar não fecha a resposta que a pessoa abriu depois", async ({ page }) => {
  const business = await createBookableBusiness();
  const { tenantId } = business;
  await withDatabase((prisma) =>
    prisma.readyAnswer.createMany({
      data: ["Convênio", "Estacionamento"].map((title) => ({
        ...{ tenantId, title, keywords: ["vaga"], answer: "Ainda não temos." },
      })),
    }),
  );
  await open(page, business.owner, "/painel/configuracoes/respostas");
  const release = await hold(page, "**/api/business/answers/*");
  const dialog = page.getByRole("dialog");
  await button(page, "Estacionamento").click();
  await dialog.getByLabel("Resposta", { exact: true }).fill("Duas vagas na porta.");
  await button(page, "Salvar resposta").click();
  await dialog.getByRole("button", { name: "Fechar" }).click();
  await button(page, "Convênio").click();
  release();
  await expect(notice(page, "Resposta salva.")).toBeVisible();
  await expect(dialog.getByLabel("Assunto")).toHaveValue("Convênio");
});

test("desligar o número pergunta antes, porque para tudo; ligar, não", async ({ page }) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/configuracoes/mensagens");
  await button(page, "Desligar").click();
  const question = page.getByRole("dialog", { name: "Desligar este número?" });
  await expectNoBarriers(page, "Desligar o número");
  await question.getByRole("button", { name: "Voltar" }).click();
  await expect(question).toHaveCount(0);
  await expect(button(page, "Desligar")).toBeFocused();
  await button(page, "Desligar").click();
  await question.getByRole("button", { name: "Desligar" }).click();
  await expect(notice(page, "Número desligado.")).toBeVisible();
  await button(page, "Ligar").click();
  await expect(notice(page, "Número ligado.")).toBeVisible();
});

test("a situação da inteligência artificial é a deste negócio", async ({ page }) => {
  const business = await createBookableBusiness();
  await open(page, business.owner, "/painel/configuracoes/situacao");
  await expect(page.getByText("Demonstração: respostas simuladas")).toBeVisible();
  await page.goto("/painel/configuracoes/robo");
  await page.getByLabel("Usar inteligência artificial para entender as mensagens").uncheck();
  await button(page, "Salvar robô").click();
  await expect(notice(page, "Robô salvo. Vale a partir da próxima mensagem.")).toBeVisible();
  await page.goto("/painel/configuracoes/situacao");
  await expect(page.getByText("Desligada por este negócio: o robô atende pelo menu")).toBeVisible();
});

test("quem pediu para parar deixa de ser avisado", async ({ page }) => {
  const business = await createBookableBusiness();
  await callTeam(business, { customer: "Fábio", text: "Oi" });
  await open(page, business.owner, "/painel/clientes");
  await page.getByLabel("Nome ou telefone").fill("fabio");
  await button(page, "Procurar").click();
  await page.getByRole("link", { name: "Fábio" }).click();
  await button(page, "Parar de avisar").click();
  await expect(page.getByText(/^Pediu para PARAR/)).toBeVisible();
  await page.reload();
  await expect(button(page, "Voltar a avisar")).toBeVisible();

  // Quem usa nome de usuário no WhatsApp também recebe lembrete, mesmo sem telefone na ficha.
  const { id } = await withDatabase((prisma) =>
    prisma.customer.create({
      data: { tenantId: business.tenantId, name: "Bia", whatsappUserId: randomUUID() },
    }),
  );
  await page.goto(`/painel/clientes/${id}`);
  await expect(button(page, "Parar de avisar")).toBeVisible();
});

test("envio que não chegou acende o aviso, e só some quando alguém decide", async ({ page }) => {
  const business = await createBookableBusiness();
  await withDatabase((prisma) =>
    prisma.outboxEvent.create({
      data: {
        tenantId: business.tenantId,
        type: "agenda.released",
        payload: {},
        dedupeKey: randomUUID(),
        status: "dead",
        lastError: "provider_unavailable",
      },
    }),
  );
  await open(page, business.owner, "/painel");
  await expect(page.getByText("1 envio não chegou.")).toBeVisible();
  await page.getByRole("link", { name: "Ver", exact: true }).click();
  const stuck = page.getByRole("list", { name: "Envios que não chegaram" });
  await expect(stuck).toContainText("Oferta do horário que abriu");
  // O que sai da lista não volta mais: um toque só não basta.
  const drop = button(page, "Deixar para lá: Oferta do horário que abriu");
  await drop.click();
  const question = page.getByRole("dialog", { name: "Deixar para lá?" });
  await expectNoBarriers(page, "Deixar o envio para lá");
  await question.getByRole("button", { name: "Voltar" }).click();
  await expect(question).toHaveCount(0);
  await expect(stuck).toContainText("Oferta do horário que abriu");
  await drop.click();
  await question.getByRole("button", { name: "Deixar para lá" }).click();
  await expect(page.getByText("Nenhum. Está tudo em dia.")).toBeVisible();
  await expect(page.getByText("1 envio não chegou.")).toHaveCount(0);
});

test("cancelamento que não chegou: diz de quem é, por quê, e dá para tentar de novo", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const { tenantId } = business;
  const startsAt = instantAt(DAY, 10 * 60, TIMEZONE);
  await bookFor(business, { startsAt, customer: "João Batista", status: "cancelled" });
  await withDatabase(async (prisma) => {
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
  await open(page, business.owner, "/painel/configuracoes/situacao");
  const stuck = page.getByRole("list", { name: "Envios que não chegaram" });
  await expect(stuck).toContainText("Aviso de horário cancelado");
  await expect(stuck).toContainText(/João Batista · horário de .*10:00/);
  await expect(stuck).toContainText(
    "O WhatsApp não entrega neste número. Confira o telefone no cadastro.",
  );
  await button(page, "Tentar de novo: Aviso de horário cancelado").click();
  await expect(page.getByText(/^De volta à fila\./)).toBeVisible();
  await expect(page.getByText("Nenhum. Está tudo em dia.")).toBeVisible();
});
