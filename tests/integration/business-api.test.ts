import { beforeEach, describe, expect, it } from "vitest";
import { POST as book } from "@/app/api/appointments/route";
import { PATCH as saveAi } from "@/app/api/business/ai/route";
import { DELETE as dropAnswer, PATCH as saveAnswer } from "@/app/api/business/answers/[id]/route";
import { POST as addAnswer } from "@/app/api/business/answers/route";
import { PUT as switchChannel } from "@/app/api/business/channels/[id]/route";
import { DELETE as reopen } from "@/app/api/business/closures/[id]/route";
import { POST as closeDay } from "@/app/api/business/closures/route";
import { PUT as saveHours } from "@/app/api/business/hours/route";
import { PATCH as savePolicies } from "@/app/api/business/policies/route";
import { PATCH as saveProfile } from "@/app/api/business/profile/route";
import { PUT as saveReminders } from "@/app/api/business/reminders/route";
import { PUT as saveSlug } from "@/app/api/business/slug/route";
import { addDaysToDate, localDate } from "@/lib/time";
import { getAiSettings } from "@/server/modules/ai/settings";
import { listClosures } from "@/server/modules/business/opening-hours";
import { getPolicies, listReminderRules } from "@/server/modules/business/policies";
import { getProfile } from "@/server/modules/business/profile";
import { listReadyAnswers } from "@/server/modules/business/ready-answers";
import { findPublicBusiness } from "@/server/modules/public-page/public-business";
import type { RouteHandler } from "@/server/platform/http/route";
import { DAY, signIn, slot } from "../support/api";
import {
  adminDb,
  appointmentData,
  createOpenBusiness,
  type OpenBusinessFixture,
} from "../support/fixtures";
import { call, type Method } from "../support/http";
import { untilBlocking, untilQueuedFor } from "../support/locks";
import { processEvents } from "../support/outbox";
import { at, storedEvents } from "../support/scheduling";

let business: OpenBusinessFixture;
let cookie: string;
beforeEach(async () => {
  business = await createOpenBusiness({ professionals: 2 });
  cookie = await signIn(business.tenantId, { role: "admin" });
});

const save = (route: RouteHandler, body: object, params: Record<string, string> = {}) =>
  call(route, "PUT", { cookie, body, params });
/** Só o que mudou: o resto fica como está. */
const change = (route: RouteHandler, body: object, params: Record<string, string> = {}) =>
  call(route, "PATCH", { cookie, body, params });

const bookAt = (clock: string, date = DAY) =>
  call(book, "POST", {
    cookie,
    body: {
      serviceId: business.service.id,
      professionalId: business.professional.id,
      startsAt: slot(clock, date),
      customerId: business.customer.id,
    },
  });

const releases = async () =>
  (await storedEvents(business.tenantId, "agenda.released")).map(
    ({ payload }) => (payload as { professionalId: string }).professionalId,
  );
const everyone = () => business.team.map(({ id }) => id).sort();

const lastAudit = () =>
  adminDb.auditLog.findFirstOrThrow({
    where: { tenantId: business.tenantId, entityType: { not: "appointment" } },
    orderBy: { id: "desc" },
  });

describe("horário de funcionamento", () => {
  const everyDay = (startMinute: number, endMinute: number) =>
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute, endMinute }));

  it("troca a semana, mostra quem ficou de fora e avisa a lista de espera", async () => {
    const { appointment } = (await bookAt("09:00")).body;
    await bookAt("14:00");
    const { status, body } = await save(saveHours, { hours: everyDay(600, 1080) });
    expect(status).toBe(200);
    expect(body.hours).toHaveLength(7);
    expect(body.affected).toMatchObject([{ id: appointment.id, customerName: "Cliente" }]);
    expect((await releases()).sort()).toEqual(everyone());
    expect(await lastAudit()).toMatchObject({ entityType: "business", action: "hours_changed" });
    // A equipe encaixa em horário de trabalho: às 9h o negócio não abre mais.
    expect((await bookAt("09:30")).status).toBe(409);
  });

  it("aceita fechar para almoço e recusa horário por cima de outro", async () => {
    const lunch = [
      { weekday: 1, startMinute: 540, endMinute: 720 },
      { weekday: 1, startMinute: 780, endMinute: 1080 },
    ];
    expect((await save(saveHours, { hours: lunch })).status).toBe(200);
    const clash = [...lunch, { weekday: 1, startMinute: 700, endMinute: 800 }];
    expect(await save(saveHours, { hours: clash })).toMatchObject({
      status: 422,
      body: { error: { fields: { hours: ["Há horários sobrepostos no mesmo dia."] } } },
    });
  });

  it("dois salvando ao mesmo tempo: vale uma das semanas, nunca a mistura", async () => {
    const answers = await Promise.all([
      save(saveHours, { hours: everyDay(480, 720) }),
      save(saveHours, { hours: everyDay(780, 1200) }),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    const stored = await adminDb.businessHour.findMany({
      where: { tenantId: business.tenantId },
    });
    expect(stored).toHaveLength(7);
    expect(new Set(stored.map(({ startMinute }) => startMinute)).size).toBe(1);
  });

  it("também sem nenhum profissional cadastrado, dois salvando não se misturam", async () => {
    const { tenantId } = business;
    await adminDb.professionalShift.deleteMany({ where: { tenantId } });
    await adminDb.professionalService.deleteMany({ where: { tenantId } });
    await adminDb.professional.deleteMany({ where: { tenantId } });
    await Promise.all([
      save(saveHours, { hours: everyDay(480, 720) }),
      save(saveHours, { hours: everyDay(780, 1200) }),
    ]);
    expect(await adminDb.businessHour.count({ where: { tenantId } })).toBe(7);
  });
});

describe("dias fechados", () => {
  const holiday = { date: DAY, kind: "holiday", name: "Feriado da cidade" };
  const close = (body: object = holiday, key?: string) =>
    call(closeDay, "POST", { cookie, body, key });

  it("fecha o dia, mostra quem estava marcado e recusa novos", async () => {
    const { appointment } = (await bookAt("10:00")).body;
    await bookAt("10:00", addDaysToDate(DAY, 1));
    const { status, body } = await close();
    expect(status).toBe(201);
    expect(body).toMatchObject({ closure: holiday, affected: [{ id: appointment.id }] });
    // A coluna é só data: gravar com fuso jogaria o fechamento para a véspera.
    expect(await listClosures(business.tenantId, DAY)).toMatchObject([{ date: DAY }]);
    expect((await bookAt("15:00")).status).toBe(409);
    // Fechar não abre horário para ninguém.
    expect(await releases()).toEqual([]);
  });

  it("reabrir devolve o dia e avisa a lista de espera", async () => {
    const { id } = (await close()).body.closure;
    expect((await call(reopen, "DELETE", { cookie, params: { id } })).status).toBe(204);
    expect(await listClosures(business.tenantId, DAY)).toEqual([]);
    expect((await releases()).sort()).toEqual(everyone());
    expect((await bookAt("15:00")).status).toBe(201);
    expect((await call(reopen, "DELETE", { cookie, params: { id } })).status).toBe(404);
  });

  it("quem estava marcando no instante do fechamento aparece na lista", async () => {
    const { professional } = business;
    const closing = await adminDb.$transaction(async (db) => {
      await db.$executeRaw`SELECT app.lock_agenda(${professional.id}::uuid)`;
      const answer = close();
      await untilQueuedFor(professional.id);
      const startsAt = at("16:00", DAY);
      await db.appointment.create({ data: appointmentData(business, { startsAt }) });
      return { answer };
    });
    expect((await closing.answer).body.affected).toHaveLength(1);
  });

  it("o mesmo dia não fecha duas vezes, a não ser que seja o mesmo pedido", async () => {
    const first = await close(holiday, "mesmo-pedido");
    const second = await close(holiday, "mesmo-pedido");
    expect(second.body.closure.id).toBe(first.body.closure.id);
    expect(await close()).toMatchObject({
      status: 422,
      body: { error: { fields: { date: ["Este dia já está marcado como fechado."] } } },
    });
  });

  it("dia que já passou é engano", async () => {
    const yesterday = addDaysToDate(localDate(new Date(), "America/Sao_Paulo"), -1);
    expect(await close({ ...holiday, date: yesterday })).toMatchObject({
      status: 422,
      body: { error: { fields: { date: ["Este dia já passou."] } } },
    });
  });
});

describe("dados do negócio", () => {
  const profile = {
    name: "Estúdio Novo",
    phone: "(11) 98888-7777",
    address: "Rua das Flores, 10\nCentro",
    paymentMethods: "Pix e cartão",
    timezone: "America/Sao_Paulo",
  };

  it("salva, com o telefone no formato de sempre e em branco como nada", async () => {
    const { status, body } = await change(saveProfile, profile);
    expect(status).toBe(200);
    expect(body).toEqual({ profile: { ...profile, phone: "+5511988887777" }, affected: [] });
    await change(saveProfile, { ...profile, phone: "", address: "", paymentMethods: "" });
    expect(await getProfile(business.tenantId)).toMatchObject({
      phone: null,
      address: null,
      paymentMethods: null,
    });
    expect(await releases()).toEqual([]);
    const { before, after } = await lastAudit();
    expect(JSON.stringify([before, after])).not.toContain("Flores");
  });

  it("trocar o fuso não move o que está marcado, e mostra o que ficou de fora", async () => {
    const { appointment } = (await bookAt("09:00")).body;
    const inManaus = { ...profile, timezone: "America/Manaus" };
    const { body } = await change(saveProfile, inManaus);
    // 9h em São Paulo são 8h em Manaus: antes de abrir.
    expect(body.affected).toMatchObject([{ id: appointment.id, startsAt: slot("09:00") }]);
    expect((await releases()).sort()).toEqual(everyone());
  });

  it("o que não veio fica como está: uma tela não desfaz o que a outra salvou", async () => {
    await change(saveProfile, profile);
    const before = await getProfile(business.tenantId);
    await change(saveProfile, { phone: "(11) 97777-6666" });
    const { body } = await change(saveProfile, { address: "Rua Nova, 20" });
    expect(body).toEqual({
      profile: { ...before, phone: "+5511977776666", address: "Rua Nova, 20" },
      affected: [],
    });
    // Sem mexer no fuso, ninguém fica fora do expediente nem a lista de espera é acordada.
    expect(await releases()).toEqual([]);
  });

  it("recusa fuso inventado", async () => {
    const { body } = await change(saveProfile, { ...profile, timezone: "America/Nenhures" });
    expect(body.error.fields).toEqual({ timezone: ["Fuso desconhecido."] });
  });
});

describe("endereço do link público", () => {
  const unique = () => `casa-${crypto.randomUUID().slice(0, 8)}`;
  const rename = (slug: string, session = cookie) =>
    call(saveSlug, "PUT", { cookie: session, body: { slug } });

  it("o link antigo continua levando ao negócio, e ninguém mais o pega", async () => {
    const { tenant, tenantId } = business;
    const slug = unique();
    expect(await rename(slug)).toMatchObject({ status: 200, body: { slug } });
    expect(await findPublicBusiness(tenant.slug)).toEqual({ tenantId, slug, name: tenant.name });
    expect(await findPublicBusiness(slug)).toMatchObject({ tenantId, slug });

    const other = await createOpenBusiness();
    const session = await signIn(other.tenantId);
    for (const taken of [tenant.slug, slug]) {
      expect(await rename(taken, session)).toMatchObject({
        status: 422,
        body: {
          error: { fields: { slug: ["Este endereço já é de outro negócio. Escolha outro."] } },
        },
      });
    }
    // Voltar ao que já foi seu pode.
    expect((await rename(tenant.slug)).status).toBe(200);
  });

  it("tem teto de trocas, também para várias ao mesmo tempo", async () => {
    const answers = await Promise.all(Array.from({ length: 7 }, () => rename(unique())));
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(4);
    expect(answers.filter(({ body }) => body.error?.code === "too_many_slugs")).toHaveLength(3);
    expect((await rename(business.tenant.slug)).status).toBe(200);
  });

  it.each(["ab", "Com Espaço", "com_sublinhado", "-comeca", "acentuação"])(
    "recusa %s",
    async (slug) => {
      expect((await rename(slug)).status).toBe(422);
    },
  );
});

describe("políticas e lembretes", () => {
  const policies = {
    slotStepMinutes: 20,
    cancelMinNoticeMinutes: 0,
    rescheduleMinNoticeMinutes: 1440,
    waitlistOfferMinutes: 45,
    quietFromMinute: 1260,
    quietUntilMinute: 480,
    dailyMessageLimit: 300,
  };

  it("salva as políticas e avisa a lista de espera, que passa a ver outra grade", async () => {
    expect(await change(savePolicies, policies)).toMatchObject({ status: 200, body: { policies } });
    expect(await getPolicies(business.tenantId)).toEqual(policies);
    expect((await releases()).sort()).toEqual(everyone());
    expect(await lastAudit()).toMatchObject({
      action: "policies_changed",
      after: { slotStepMinutes: 20 },
    });
  });

  it("o silêncio e as regras são de telas diferentes, e uma não desfaz a outra", async () => {
    await change(savePolicies, policies);
    await Promise.all([
      change(savePolicies, { cancelMinNoticeMinutes: 180 }),
      change(savePolicies, { quietFromMinute: 0, quietUntilMinute: 0 }),
    ]);
    expect(await getPolicies(business.tenantId)).toEqual({
      ...policies,
      cancelMinNoticeMinutes: 180,
      quietFromMinute: 0,
      quietUntilMinute: 0,
    });
    const { before, after } = await lastAudit();
    expect(Object.keys(after as object).sort()).toEqual(Object.keys(before as object).sort());
  });

  it.each([
    ["passo zero", { slotStepMinutes: 0 }, "slotStepMinutes"],
    ["aviso negativo", { cancelMinNoticeMinutes: -10 }, "cancelMinNoticeMinutes"],
    ["silêncio às 24h", { quietFromMinute: 1440 }, "quietFromMinute"],
    ["teto que não atende ninguém", { dailyMessageLimit: 9 }, "dailyMessageLimit"],
    ["teto que não segura nada", { dailyMessageLimit: 10_001 }, "dailyMessageLimit"],
  ])("recusa %s", async (_, wrong, field) => {
    const { status, body } = await change(savePolicies, { ...policies, ...wrong });
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual([field]);
  });

  it("troca os lembretes: o que sai não é mais enviado, o que entra vale dali em diante", async () => {
    // Marcado com os lembretes de fábrica: um dia e duas horas antes.
    await bookAt("10:00");
    const rules = [
      { minutesBefore: 60, asksForConfirmation: false },
      { minutesBefore: 1440, asksForConfirmation: true },
    ];
    const { body } = await save(saveReminders, { rules });
    expect(body.rules).toEqual([rules[1], rules[0]]);
    await bookAt("14:00");

    const sentAt = async (clock: string, date = DAY) => {
      const messages = await processEvents(business.tenantId, new Date(slot(clock, date)));
      return messages.flatMap(({ content }) =>
        content.kind === "appointment_reminder" ? [content.startsAt.toISOString()] : [],
      );
    };
    // O de um dia antes continua valendo para os dois.
    const dayBefore = addDaysToDate(DAY, -1);
    expect(await sentAt("10:00", dayBefore)).toEqual([slot("10:00")]);
    expect(await sentAt("14:00", dayBefore)).toEqual([slot("14:00")]);
    // Quem já estava marcado perde o de duas horas e não ganha o de uma.
    expect(await sentAt("08:00")).toEqual([]);
    expect(await sentAt("09:00")).toEqual([]);
    expect(await sentAt("13:00")).toEqual([slot("14:00")]);
  });

  it("sem lembrete nenhum também vale", async () => {
    expect((await save(saveReminders, { rules: [] })).status).toBe(200);
    expect(await listReminderRules(business.tenantId)).toEqual([]);
  });

  it("dois salvando ao mesmo tempo não misturam as listas", async () => {
    const rule = (minutesBefore: number) => ({ minutesBefore, asksForConfirmation: false });
    const answers = await Promise.all([
      save(saveReminders, { rules: [rule(60), rule(120)] }),
      save(saveReminders, { rules: [rule(180), rule(240)] }),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    expect([[120, 60].join(), [240, 180].join()]).toContain(
      (await listReminderRules(business.tenantId)).map((each) => each.minutesBefore).join(),
    );
  });

  it("recusa dois lembretes na mesma hora", async () => {
    const twice = { minutesBefore: 60, asksForConfirmation: false };
    expect(await save(saveReminders, { rules: [twice, twice] })).toMatchObject({
      status: 422,
      body: {
        error: { fields: { rules: ["Há dois lembretes com a mesma antecedência."] } },
      },
    });
  });
});

describe("configurações da IA", () => {
  const settings = {
    enabled: false,
    assistantName: "Lara",
    tone: "direto",
    executeConfidence: 0.9,
    clarifyConfidence: 0.4,
    automatedCategories: { add: [], remove: ["suporte"] },
    greetingMessage: "Oi! Eu sou a Lara.",
    handoffMessage: "",
    fallbackMessage: null,
  };
  /** O negócio nasce com agendamento, cancelamentos e suporte por conta do robô. */
  const saved = {
    ...settings,
    automatedCategories: ["agendamento", "cancelamentos"],
    handoffMessage: null,
  };

  it("salva, e a auditoria guarda só o que decide, sem os textos", async () => {
    const { status, body } = await change(saveAi, settings);
    expect(status).toBe(200);
    expect(body.settings).toEqual(saved);
    expect(await getAiSettings(business.tenantId)).toEqual(saved);
    const { after } = await lastAudit();
    expect(after).toMatchObject({ enabled: false, executeConfidence: 0.9 });
    expect(JSON.stringify(after)).not.toContain("Lara");
  });

  it("perguntar de novo precisa vir antes de agir sozinho", async () => {
    const { body } = await change(saveAi, { ...settings, clarifyConfidence: 0.9 });
    expect(Object.keys(body.error.fields)).toEqual(["clarifyConfidence"]);
  });

  it("e isso vale também contra o que já estava salvo", async () => {
    await change(saveAi, settings);
    const { status, body } = await change(saveAi, { executeConfidence: 0.4 });
    expect(status).toBe(422);
    expect(Object.keys(body.error.fields)).toEqual(["clarifyConfidence"]);
    expect(await getAiSettings(business.tenantId)).toMatchObject({ executeConfidence: 0.9 });
  });

  it("cada limite vindo de uma tela, ao mesmo tempo: o segundo é conferido contra o primeiro", async () => {
    await change(saveAi, settings);
    const { race } = await adminDb.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT 1 FROM ai_settings WHERE tenant_id = ${business.tenantId}::uuid FOR UPDATE`;
      const race = Promise.all([
        change(saveAi, { executeConfidence: 0.5 }),
        change(saveAi, { clarifyConfidence: 0.6 }),
      ]);
      await untilBlocking(tx, 2);
      return { race };
    });
    expect((await race).map(({ status }) => status).sort()).toEqual([200, 422]);
  });

  it("religar o robô não devolve o texto que outra tela trocou", async () => {
    await change(saveAi, settings);
    await change(saveAi, { greetingMessage: "Olá!" });
    const { body } = await change(saveAi, { enabled: true });
    expect(body.settings).toEqual({ ...saved, enabled: true, greetingMessage: "Olá!" });
  });

  it("um assunto mudado em cada tela: os dois ficam", async () => {
    const subjects = (add: string[], remove: string[]) =>
      change(saveAi, { automatedCategories: { add, remove } });
    await subjects([], ["cancelamentos"]);
    await subjects(["suporte"], ["agendamento"]);
    const { body } = await subjects(["suporte", "financeiro"], []);
    expect(body.settings.automatedCategories.toSorted()).toEqual(["financeiro", "suporte"]);
    const { automatedCategories } = body.settings;
    expect((await lastAudit()).after).toMatchObject({ automatedCategories });
  });

  it("recusa categoria que não existe", async () => {
    const wrong = { automatedCategories: { add: ["fofoca"], remove: [] } };
    expect((await change(saveAi, wrong)).status).toBe(422);
  });
});

describe("respostas prontas", () => {
  const answer = { title: "Wi-Fi", keywords: ["Wi-Fi", "internet", "WI-FI"], answer: "Senha: 123" };
  const add = (body: object = answer) => call(addAnswer, "POST", { cookie, body });

  it("guarda as palavras do jeito que são procuradas, sem repetir", async () => {
    const { status, body } = await add();
    expect(status).toBe(201);
    expect(body.answer).toEqual({
      id: expect.any(String),
      title: "Wi-Fi",
      keywords: ["wi fi", "internet"],
      answer: "Senha: 123",
    });
  });

  it("edita e apaga", async () => {
    const { id } = (await add()).body.answer;
    const edited = { answer: "Peça no balcão." };
    expect((await change(saveAnswer, edited, { id })).body.answer).toEqual({
      id,
      title: "Wi-Fi",
      keywords: ["wi fi", "internet"],
      answer: "Peça no balcão.",
    });
    expect((await call(dropAnswer, "DELETE", { cookie, params: { id } })).status).toBe(204);
    expect(await listReadyAnswers(business.tenantId)).toEqual([]);
    expect((await change(saveAnswer, edited, { id })).status).toBe(404);
    expect((await call(dropAnswer, "DELETE", { cookie, params: { id } })).status).toBe(404);
  });

  it("nome repetido, sem palavra ou só com pontuação: erro no campo", async () => {
    await add();
    const errors = [await add(), await add({ ...answer, title: "X", keywords: ["!!!"] })];
    expect(errors.map(({ body }) => Object.keys(body.error.fields))).toEqual([
      ["title"],
      ["keywords"],
    ]);
  });

  it("tem teto", async () => {
    await adminDb.readyAnswer.createMany({
      data: Array.from({ length: 50 }, (_, index) => ({
        tenantId: business.tenantId,
        title: `Resposta ${index}`,
        keywords: ["x1"],
        answer: "ok",
      })),
    });
    expect((await add()).body.error.code).toBe("too_many_ready_answers");
  });
});

describe("números de WhatsApp", () => {
  it("ligar um desliga o outro; desligar todos também vale", async () => {
    const { tenantId, channel } = business;
    const spare = await adminDb.messagingChannel.create({
      data: { tenantId, provider: "fake", externalId: crypto.randomUUID(), active: false },
    });
    const turn = (id: string, active: boolean) => save(switchChannel, { active }, { id });
    expect((await turn(spare.id, true)).body.channels).toMatchObject([
      { id: spare.id, active: true },
      { id: channel.id, active: false },
    ]);
    expect((await turn(spare.id, false)).body.channels).toMatchObject([
      { active: false },
      { active: false },
    ]);
    expect(await lastAudit()).toMatchObject({
      entityType: "messaging_channel",
      action: "deactivated",
    });
    // O identificador na Meta não interessa à tela.
    expect(JSON.stringify((await turn(channel.id, true)).body)).not.toContain(channel.externalId);
  });

  it("dois ligados ao mesmo tempo: fica um", async () => {
    const { tenantId } = business;
    const spares = await adminDb.messagingChannel.createManyAndReturn({
      data: [1, 2, 3].map(() => ({
        tenantId,
        provider: "fake" as const,
        externalId: crypto.randomUUID(),
        active: false,
      })),
    });
    await Promise.all(spares.map(({ id }) => save(switchChannel, { active: true }, { id })));
    expect(await adminDb.messagingChannel.count({ where: { tenantId, active: true } })).toBe(1);
  });
});

it("salvar sem ter mudado nada não é erro nem muda nada", async () => {
  const { tenantId } = business;
  const read = () =>
    Promise.all([getProfile(tenantId), getPolicies(tenantId), getAiSettings(tenantId)]);
  const before = await read();
  const answers = await Promise.all(
    [saveProfile, savePolicies, saveAi].map((route) => change(route, {})),
  );
  expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
  expect(await read()).toEqual(before);
});

it("quem só atende não muda nada do negócio", async () => {
  const staff = await signIn(business.tenantId, { role: "staff", canViewAllSchedules: true });
  const id = business.channel.id;
  const attempts: [RouteHandler, Method][] = [
    [saveHours, "PUT"],
    [closeDay, "POST"],
    [reopen, "DELETE"],
    [saveProfile, "PATCH"],
    [saveSlug, "PUT"],
    [savePolicies, "PATCH"],
    [saveReminders, "PUT"],
    [saveAi, "PATCH"],
    [addAnswer, "POST"],
    [saveAnswer, "PATCH"],
    [dropAnswer, "DELETE"],
    [switchChannel, "PUT"],
  ];
  for (const [route, method] of attempts) {
    const { status } = await call(route, method, { cookie: staff, params: { id }, body: {} });
    expect(status).toBe(403);
  }
});
