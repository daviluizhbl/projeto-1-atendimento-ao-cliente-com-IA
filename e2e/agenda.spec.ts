import { expect, test, type Page } from "@playwright/test";
import { instantAt, localDate } from "@/lib/time";
import { bookFor, createBookableBusiness, DAY, TIMEZONE, withDatabase } from "./fixtures";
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
  await nina.getByRole("button", { name: "10:00 às 10:30, Bia Prado, Corte, Confirmado" }).click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Remarcar" }).click();
  const moving = dialog(page, "Remarcar");
  await moving.getByText("15:30", { exact: true }).click();
  await moving.getByRole("button", { name: "Remarcar" }).click();
  await expect(page.getByText(/^Horário remarcado para .*, às 15:30\.$/)).toBeVisible();

  const moved = nina.getByRole("button", { name: /^15:30 às 16:00, Bia Prado/ });
  await expect(nina.getByRole("button")).toHaveCount(1);
  await moved.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Cancelar horário" }).click();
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
  const business = await createBookableBusiness();
  await signIn(page, business.owner);
  await expect(page).toHaveURL("/painel");
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.waitForURL("/painel/agenda");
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

test("bloquear com gente marcada mostra quem ficou dentro, e dá para voltar atrás", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  await bookFor(business, { startsAt: at(10), customer: "Duda" });
  await openAgenda(page, business.owner);

  await page.getByRole("button", { name: "Bloquear" }).click();
  const blocking = dialog(page, "Bloquear horário");
  await blocking.getByLabel("Começa às").fill("09:00");
  await blocking.getByLabel("Termina às").fill("12:00");
  await blocking.getByLabel("Motivo").fill("Médico");
  await blocking.getByRole("button", { name: "Bloquear horário" }).click();

  const inside = dialog(page, "Bloqueado, com gente marcada");
  await expect(inside.getByRole("list", { name: "Horários atingidos" })).toContainText("Duda");
  await inside.getByRole("button", { name: "Fechar" }).click();

  await board(page).getByRole("button", { name: "Bloqueado: Médico" }).click();
  await dialog(page, "Horário bloqueado").getByRole("button", { name: "Remover bloqueio" }).click();
  await expect(page.getByText("Bloqueio removido.")).toBeVisible();
  await expect(board(page).getByRole("button", { name: /^Bloqueado/ })).toHaveCount(0);
  // Quem estava marcado continua marcado.
  await expect(board(page).getByRole("button", { name: /Duda/ })).toBeVisible();
});

test("depois do horário, a equipe registra a falta e pode corrigir para concluído", async ({
  page,
}) => {
  const business = await createBookableBusiness();
  const startsAt = new Date(Date.now() - 2 * 60 * 60_000);
  await bookFor(business, { startsAt, customer: "Eva" });
  await openAgenda(page, business.owner, localDate(startsAt, TIMEZONE));

  const eva = board(page).getByRole("button", { name: /Eva/ });
  await eva.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Marcar falta" }).click();
  await expect(page.getByText("Falta registrada: Eva.")).toBeVisible();
  await expect(eva).toHaveAccessibleName(/Faltou$/);

  await eva.click();
  await dialog(page, "Agendamento").getByRole("button", { name: "Concluir" }).click();
  await expect(page.getByText("Atendimento concluído.")).toBeVisible();
  await expect(eva).toHaveAccessibleName(/Concluído$/);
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
    await expect(board(page).getByRole("button", { name: /^10:00 às 10:30, Gil/ })).toBeVisible();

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
