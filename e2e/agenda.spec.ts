import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { addDaysToDate, instantAt, localDate } from "@/lib/time";
import { expectNoBarriers } from "./barriers";
import { bookFor, createBookableBusiness, DAY, hire, TIMEZONE, withDatabase } from "./fixtures";
import { hold } from "./network";
import { signIn } from "./sign-in";

// A equipe mexendo na agenda pela tela. As regras são provadas nos testes de integração.

const at = (hour: number) => instantAt(DAY, hour * 60, TIMEZONE);
const board = (page: Page) => page.getByRole("region", { name: "Quadro da agenda" });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });

async function openAgenda(page: Page, owner: string, date = DAY): Promise<void> {
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(`/painel/agenda?data=${date}`);
  await expect(board(page)).toBeVisible();
}

test("marca, remarca e cancela, e a agenda acompanha sem recarregar", async ({ page }) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"] });
  await openAgenda(page, business.owner);

  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  const submit = booking.getByRole("button", { name: "Marcar horário" });
  await submit.click();
  await expect(booking.getByText("Informe nome ou telefone.")).toBeVisible();
  await expect(booking.getByText("Escolha o dia e a hora.")).toBeVisible();

  await booking.getByLabel("Nome do cliente").fill("Bia Prado");
  await booking.getByLabel("Telefone").fill("(11) 98888-1234");
  await booking.getByLabel("Profissional").selectOption("Nina");
  await booking.getByText("10:00", { exact: true }).click();
  await submit.click();
  await expect(page.getByText(/^Horário marcado para .*, às 10:00\.$/)).toBeVisible();
  await expect(booking).toBeHidden();

  const nina = board(page).getByRole("list", { name: "Nina" });
  await nina.getByRole("button", { name: "10:00 Bia Prado, Corte, até 10:30, Confirmado" }).click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Remarcar" }).click();
  const moving = dialog(page, "Remarcar");
  await moving.getByText("15:30", { exact: true }).click();
  await expectNoBarriers(page, "Remarcar");
  await moving.getByRole("button", { name: "Remarcar" }).click();
  await expect(page.getByText(/^Horário remarcado para .*, às 15:30\.$/)).toBeVisible();

  const moved = nina.getByRole("button", { name: /^15:30 Bia Prado, .*, até 16:00/ });
  await expect(nina.getByRole("button")).toHaveCount(1);
  await moved.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Cancelar horário" }).click();
  await expectNoBarriers(page, "Cancelar o horário");
  await dialog(page, "Cancelar o horário?")
    .getByRole("button", { name: "Cancelar horário" })
    .click();
  await expect(page.getByText("Horário cancelado: Bia Prado.")).toBeVisible();
  await expect(nina.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Cancelados" })).toContainText("Bia Prado");
});

test("tocar em um vazio do quadro já traz o dia, a hora e quem atende", async ({ page }) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"] });
  await openAgenda(page, business.owner);
  // O quadro começa às 9h, e cada hora tem a mesma altura: a terceira de nove é às 11h.
  const empty = board(page).getByTestId("vazio").first();
  const { height } = (await empty.boundingBox()) ?? { height: 0 };
  await empty.click({ position: { x: 20, y: (height / 9) * 2 + 4 } });

  const booking = dialog(page, "Marcar horário");
  await expect(booking.getByLabel("Dia", { exact: true })).toHaveValue(DAY);
  await expect(booking.getByLabel("Hora", { exact: true })).toHaveValue("11:00");
  const chosen = await booking.getByLabel("Profissional").locator("option:checked").textContent();
  expect(["Rita", "Nina"]).toContain(chosen);
});

test("horários curtos, um atrás do outro, são fáceis de acertar com o dedo", async ({ page }) => {
  const business = await createBookableBusiness();
  const visits = { Ana: [600, 15], Bia: [615, 15], Caio: [630, 5], Duda: [635, 5] } as const;
  for (const [customer, [start, minutes]] of Object.entries(visits)) {
    await bookFor(business, { startsAt: instantAt(DAY, start, TIMEZONE), minutes, customer });
  }
  await openAgenda(page, business.owner);
  await expectNoBarriers(page, "Quadro com horários curtos");
  for (const customer of Object.keys(visits)) {
    await board(page).getByRole("button", { name: customer }).click();
    await expect(dialog(page, "Agendamento")).toContainText(customer);
    await page.keyboard.press("Escape");
    await expect(dialog(page, "Agendamento")).toBeHidden();
  }
});

test("a semana é de um profissional por vez, e o endereço guarda o que está na tela", async ({
  page,
}) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"] });
  await bookFor(business, { startsAt: at(10), customer: "Bia Prado" });
  await openAgenda(page, business.owner);
  await expect(board(page).getByRole("heading")).toHaveCount(2);
  await page.getByRole("link", { name: "Semana", exact: true }).click();
  await expect(board(page).getByRole("heading")).toHaveCount(7);
  await page.getByLabel("Profissional", { exact: true }).selectOption("Rita");
  await expect(board(page).getByRole("button", { name: /Bia Prado/ })).toBeVisible();
  await page.reload();
  await expect(board(page).getByRole("button", { name: /Bia Prado/ })).toBeVisible();
  await page.getByLabel("Profissional", { exact: true }).selectOption("Nina");
  await expect(board(page).getByRole("button", { name: /Bia Prado/ })).toHaveCount(0);
});

test("voltar pelo navegador fecha o diálogo, e ele não reabre sozinho", async ({ page }) => {
  // O navegador só avisa que o diálogo fechou no próximo quadro da tela. Em um aparelho lento, a
  // pessoa já pode ter ido e voltado: aqui, o aviso nem chega.
  await page.addInitScript(() => {
    window.addEventListener("close", (event) => event.stopImmediatePropagation(), true);
  });
  const business = await createBookableBusiness();
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  // O endereço muda antes de a página anterior sumir, e ela tem o mesmo botão.
  await expect(board(page)).toBeVisible();
  const open = page.getByRole("button", { name: "Marcar horário" });
  await open.click();
  await expect(dialog(page, "Marcar horário")).toBeVisible();

  await page.goBack();
  await page.waitForURL("/painel");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goForward();
  await expect(board(page)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await open.click();
  await expect(dialog(page, "Marcar horário")).toBeVisible();
});

test("horário ocupado: diz que não dá, sugere os vizinhos, e um toque resolve", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await openAgenda(page, business.owner);
  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  await booking.getByLabel("Nome do cliente").fill("Caio");
  await booking.getByLabel("Hora", { exact: true }).fill("10:00");

  // Alguém marcou enquanto a janela estava aberta.
  await bookFor(business, { startsAt: at(10), customer: "Quem chegou antes" });
  const submit = booking.getByRole("button", { name: "Marcar horário" });
  await submit.click();
  await expect(booking.getByRole("alert")).toHaveText("Este horário não está disponível.");

  const nearby = booking.getByRole("group", { name: "Horários próximos que estão livres" });
  await nearby.getByText(/às 10:30$/).click();
  await submit.click();
  await expect(page.getByText(/^Horário marcado para .*, às 10:30\.$/)).toBeVisible();
});

test("as sugestões são da pergunta que as trouxe: trocou o serviço, elas saem", async ({
  page,
}) => {
  const business = await createBookableBusiness({ services: ["Barba"] });
  await bookFor(business, { startsAt: at(10), customer: "Quem chegou antes" });
  await openAgenda(page, business.owner);
  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  await booking.getByLabel("Nome do cliente").fill("Caio");
  await booking.getByLabel("Serviço").selectOption({ label: "Corte (30 min, R$\u00a050,00)" });
  await booking.getByLabel("Hora", { exact: true }).fill("10:00");
  await booking.getByRole("button", { name: "Marcar horário" }).click();
  const nearby = booking.getByRole("group", { name: "Horários próximos que estão livres" });
  await expect(nearby).toBeVisible();
  await booking.getByLabel("Serviço").selectOption({ label: "Barba (30 min, R$\u00a050,00)" });
  await expect(nearby).toHaveCount(0);
});

test("quem vê a agenda de todos e cuida só da sua marca na própria, e a tela diz isso", async ({
  page,
}) => {
  const business = await createBookableBusiness({ team: ["Rita", "Nina"] });
  const [rita, nina] = business.professionalIds;
  const email = await hire(business, nina);
  await signIn(page, email);
  await expect(page).toHaveURL("/painel");
  await page.goto(`/painel/agenda?data=${DAY}&profissional=${rita}`);
  await expect(board(page).getByRole("heading", { name: "Rita" })).toBeVisible();

  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  await expect(booking).toContainText("Na sua agenda.");
  await booking.getByLabel("Nome do cliente").fill("Hugo");
  await booking.getByText("10:00", { exact: true }).click();
  await booking.getByRole("button", { name: "Marcar horário" }).click();
  await expect(page.getByText(/^Horário marcado para .*, às 10:00\.$/)).toBeVisible();

  await page.getByRole("button", { name: "Bloquear" }).click();
  const blocking = dialog(page, "Bloquear horário");
  await expect(blocking).toContainText("Na sua agenda.");
  await blocking.getByLabel("Começa às").fill("16:00");
  await blocking.getByLabel("Termina às").fill("17:00");
  await blocking.getByRole("button", { name: "Bloquear horário" }).click();
  await expect(page.getByText("Horário bloqueado.")).toBeVisible();

  const { tenantId } = business;
  const owners = await withDatabase(async (prisma) => [
    await prisma.appointment.findFirstOrThrow({ where: { tenantId } }),
    await prisma.timeBlock.findFirstOrThrow({ where: { tenantId } }),
  ]);
  expect(owners.map(({ professionalId }) => professionalId)).toEqual([nina, nina]);
});

test("sem serviço cadastrado, diz o que falta em vez de uma lista vazia", async ({ page }) => {
  const business = await createBookableBusiness();
  const { tenantId, professionalIds } = business;
  await withDatabase((prisma) =>
    prisma.service.updateMany({ where: { tenantId }, data: { active: false } }),
  );
  await openAgenda(page, business.owner);
  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  await expect(booking).toContainText("Falta um serviço em uso, com quem o faça.");
  await expect(booking.getByRole("link", { name: "Ver os serviços" })).toBeVisible();

  await page.context().clearCookies();
  await openAgenda(page, await hire(business, professionalIds[0]));
  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(booking).toContainText("Peça a quem administra o negócio");
});

test("um pedido que termina tarde não fecha o diálogo que veio depois dele", async ({ page }) => {
  const business = await createBookableBusiness();
  await openAgenda(page, business.owner);
  const release = await hold(page, "**/api/appointments");
  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  await booking.getByLabel("Nome do cliente").fill("Caio");
  await booking.getByLabel("Hora", { exact: true }).fill("10:00");
  await booking.getByRole("button", { name: "Marcar horário" }).click();
  await booking.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Bloquear" }).click();
  const blocking = dialog(page, "Bloquear horário");
  await blocking.getByLabel("Motivo").fill("Médico");

  release();
  await expect(page.getByText(/^Horário marcado para/)).toBeAttached();
  await expect(blocking.getByLabel("Motivo")).toHaveValue("Médico");
});

test("a data digitada tecla por tecla chega inteira, e as setas mudam o campo", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await openAgenda(page, business.owner);
  const field = page.getByLabel("Ir para o dia");
  // Dia igual ao mês: a ordem dos dois no campo depende do idioma do navegador.
  const target = `${Number(DAY.slice(0, 4)) + 2}-05-05`;
  await field.focus();
  await page.keyboard.type(target.split("-").toReversed().join(""), { delay: 120 });
  await expect(page).toHaveURL(new RegExp(`data=${target}`));
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(target);

  await page.getByRole("link", { name: "Dia seguinte" }).click();
  await expect(field).toHaveValue(addDaysToDate(target, 1));

  // Muita gente escreve só os dois últimos números do ano: 05/05/28 é em 2028.
  await field.focus();
  const short = target.slice(2).split("-").toReversed().join("");
  await page.keyboard.type(short, { delay: 120 });
  await page.keyboard.press("Tab");
  await expect(field).toHaveValue(target);
  await expect(page).toHaveURL(new RegExp(`data=${target}`));

  // E um ano pela metade não fica no campo, dizendo o que a agenda não mostra.
  await field.focus();
  await page.keyboard.type(short.slice(0, 4) + "202", { delay: 120 });
  await field.blur();
  await expect(field).toHaveValue(target);
});

test("dentro do diálogo, o foco vai para a etapa nova e volta para quem abriu", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await bookFor(business, { startsAt: at(10), customer: "Duda" });
  await openAgenda(page, business.owner);
  const duda = board(page).getByRole("button", { name: /Duda/ });
  await duda.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Cancelar horário" }).click();
  await expect(page.getByRole("heading", { name: "Cancelar o horário?" })).toBeFocused();
  // Ela não tem telefone no cadastro.
  await expect(dialog(page, "Cancelar o horário?")).toContainText("O cliente não recebe aviso");
  await dialog(page, "Cancelar o horário?").getByRole("button", { name: "Voltar" }).click();
  await expect(page.getByRole("heading", { name: "Agendamento", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(duda).toBeFocused();

  await page.getByRole("button", { name: "Marcar horário" }).click();
  const booking = dialog(page, "Marcar horário");
  await booking.getByLabel("Nome do cliente").fill("dud");
  await booking.getByRole("button", { name: "Duda" }).click();
  await expect(booking.getByRole("button", { name: "Trocar" })).toBeFocused();
  await booking.getByRole("button", { name: "Trocar" }).click();
  await expect(booking.getByLabel("Nome do cliente")).toBeFocused();
});

test("bloquear com gente marcada mostra quem ficou dentro, e dá para voltar atrás", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await bookFor(business, { startsAt: at(10), customer: "Duda" });
  await bookFor(business, { startsAt: at(11), customer: "Eva" });
  await openAgenda(page, business.owner);

  await page.getByRole("button", { name: "Bloquear" }).click();
  const blocking = dialog(page, "Bloquear horário");
  await blocking.getByLabel("Começa às").fill("09:00");
  await blocking.getByLabel("Termina às").fill("12:00");
  await blocking.getByLabel("Motivo").fill("Médico");
  await expectNoBarriers(page, "Bloquear horário");
  await blocking.getByRole("button", { name: "Bloquear horário" }).click();

  const inside = dialog(page, "Bloqueado, com gente marcada");
  await expect(page.getByRole("heading", { name: "Bloqueado, com gente marcada" })).toBeFocused();
  const reached = inside.getByRole("list", { name: "Horários atingidos" });
  await expect(reached).toContainText("Duda");
  await expect(reached).toContainText("Eva");
  await expectNoBarriers(page, "Quem ficou dentro do bloqueio");

  // Dali mesmo se resolve um por um: ao terminar, a lista continua na tela.
  const duda = reached.getByRole("button", { name: /^Duda/ });
  await duda.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Remarcar" }).click();
  const moving = dialog(page, "Remarcar");
  await moving.getByText("15:30", { exact: true }).click();
  await moving.getByRole("button", { name: "Remarcar" }).click();
  await expect(moving).toHaveCount(0);
  await expect(duda).toHaveText(/Resolvido/);
  await expect(duda).toBeFocused();
  // Esc fecha só o diálogo de cima.
  const eva = reached.getByRole("button", { name: /^Eva/ });
  await eva.click();
  await expect(dialog(page, "Agendamento")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page, "Agendamento")).toHaveCount(0);
  await expect(eva).not.toHaveText(/Resolvido/);
  await inside.getByRole("button", { name: "Fechar" }).click();

  await board(page).getByRole("button", { name: "Bloqueado: Médico" }).click();
  await expectNoBarriers(page, "Horário bloqueado");
  await dialog(page, "Horário bloqueado").getByRole("button", { name: "Remover bloqueio" }).click();
  await expect(page.getByText("Bloqueio removido.")).toBeVisible();
  await expect(board(page).getByRole("button", { name: /^Bloqueado/ })).toHaveCount(0);
  // Quem estava marcado continua marcado.
  await expect(
    board(page).getByRole("button", { name: /^11:00 Eva, .*, até 11:30/ }),
  ).toBeVisible();
  await expect(
    board(page).getByRole("button", { name: /^15:30 Duda, .*, até 16:00/ }),
  ).toBeVisible();
});

test("depois do horário, a equipe registra a falta e pode corrigir para concluído", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const yesterday = addDaysToDate(localDate(new Date(), TIMEZONE), -1);
  const startsAt = instantAt(yesterday, 600, TIMEZONE);
  await bookFor(business, { startsAt, customer: "Eva" });
  const later = instantAt(yesterday, 840, TIMEZONE);
  await bookFor(business, { startsAt: later, customer: "Fábio", status: "pending_confirmation" });
  await openAgenda(page, business.owner, yesterday);

  // A cor sozinha não chega a todo mundo: só o confirmado não tem marca.
  const eva = board(page).getByRole("button", { name: /Eva/ });
  const fabio = board(page).getByRole("button", { name: /Fábio.*A confirmar$/ });
  await expect(fabio.locator("svg")).toHaveCount(1);
  await expect(eva.locator("svg")).toHaveCount(0);
  await eva.click();
  const release = await hold(page, "**/no-show");
  const details = dialog(page, "Agendamento");
  await details.getByRole("button", { name: "Marcar falta" }).click();
  // Só o botão tocado diz que está trabalhando.
  await expect(details.getByRole("button", { name: "Salvando…" })).toHaveCount(1);
  await expect(details.getByRole("button", { name: "Concluir" })).toBeVisible();
  release();
  await expect(page.getByText("Falta registrada: Eva.")).toBeVisible();
  await expect(eva).toHaveAccessibleName(/Faltou$/);
  await expect(eva.locator("svg")).toHaveCount(1);

  await eva.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Concluir" }).click();
  await expect(page.getByText("Atendimento concluído.")).toBeVisible();
  await expect(eva).toHaveAccessibleName(/Concluído$/);
  await expect(eva.locator("svg")).toHaveCount(1);

  await eva.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Mudar a hora do fim" }).click();
  await dialog(page, "Quando terminou?").getByLabel("Terminou às").fill("10:10");
  await expectNoBarriers(page, "Quando terminou");
  await dialog(page, "Quando terminou?").getByRole("button", { name: "Salvar" }).click();
  await expect(eva).toHaveAccessibleName(/^10:00 Eva, .*, até 10:10/);
});

test("quem só se conhece pelo WhatsApp, sem nome nem telefone, tem como ser chamado", async ({
  page,
}) => {
  const { owner, tenantId } = await createBookableBusiness();
  const { id } = await withDatabase((prisma) =>
    prisma.customer.create({ data: { tenantId, whatsappUserId: randomUUID() } }),
  );
  await signIn(page, owner);
  await expect(page).toHaveURL("/painel");
  await page.goto(`/painel/clientes/${id}`);
  await expect(page.getByRole("heading", { name: "Cliente sem nome", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Marcar horário" }).click();
  await expect(dialog(page, "Marcar horário")).toContainText("Cliente sem nome");
});

test("o que o cliente marca pelo link aparece na agenda aberta, sem recarregar", async ({
  page,
}) => {
  test.slow();
  const business = await createBookableBusiness();
  await openAgenda(page, business.owner);
  await expect(board(page).getByRole("button", { name: /Fábio/ })).toHaveCount(0);

  await bookFor(business, { startsAt: at(11), customer: "Fábio" });
  // A tela se atualiza a cada 30 segundos.
  await expect(board(page).getByRole("button", { name: /Fábio/ })).toBeVisible({
    timeout: 45_000,
  });
});

test.describe("com o aparelho em outro fuso", () => {
  test.use({ timezoneId: "Asia/Tokyo" });

  test("a hora na tela e a que fica gravada continuam as do negócio", async ({ page }) => {
    const business = await createBookableBusiness();
    await bookFor(business, { startsAt: at(10), customer: "Gil" });
    await openAgenda(page, business.owner);
    await expect(
      board(page).getByRole("button", { name: /^10:00 Gil, .*, até 10:30/ }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Marcar horário" }).click();
    const booking = dialog(page, "Marcar horário");
    await expect(booking.getByLabel("Dia", { exact: true })).toHaveValue(DAY);
    await booking.getByLabel("Nome do cliente").fill("Hugo");
    await booking.getByLabel("Hora", { exact: true }).fill("14:00");
    await booking.getByRole("button", { name: "Marcar horário" }).click();
    await expect(page.getByText(/^Horário marcado para .*, às 14:00\.$/)).toBeVisible();

    await page.getByRole("button", { name: "Bloquear" }).click();
    const blocking = dialog(page, "Bloquear horário");
    await blocking.getByLabel("Começa às").fill("16:00");
    await blocking.getByLabel("Termina às").fill("17:00");
    await blocking.getByRole("button", { name: "Bloquear horário" }).click();
    await expect(blocking).toBeHidden();

    const { tenantId } = business;
    const saved = await withDatabase(async (prisma) => ({
      booked: await prisma.appointment.findFirst({
        where: { tenantId, customer: { name: "Hugo" } },
        select: { startsAt: true },
      }),
      blocked: await prisma.timeBlock.findFirst({
        where: { tenantId },
        select: { startsAt: true, endsAt: true },
      }),
    }));
    expect(saved).toEqual({
      booked: { startsAt: at(14) },
      blocked: { startsAt: at(16), endsAt: at(17) },
    });
  });
});
