import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Demo as DemoType } from "../demo/demo.ts";
import { ORIGINALS } from "../demo/swaps.ts";
import { bundle, Demo } from "./bundle.ts";
import { MONDAY, stoppedAt } from "./clock.ts";

const open = (at = MONDAY) => new Demo(stoppedAt(at));

/** O que o negócio respondeu a esta mensagem. */
async function reply(demo: DemoType, text: string): Promise<string> {
  const before = demo.lines().length;
  await demo.say(text);
  return demo
    .lines()
    .slice(before)
    .filter(({ from }) => from === "business")
    .map((line) => line.text)
    .join("\n");
}

const visitorVisits = (demo: DemoType, date: string) =>
  demo
    .sheet(date)
    .flatMap(({ professional, visits }) => visits.map((visit) => ({ ...visit, professional })))
    .filter(({ isVisitor }) => isVisitor);

/** Marca o primeiro horário livre em hora cheia, com quem estiver livre. */
async function book(demo: DemoType) {
  const { date, time } = await demo.freeTime("Corte + barba");
  const [, month, day] = date.split("-");
  await demo.say(`Quero corte e barba dia ${day}/${month} às ${time}`);
  await demo.say("Tanto faz");
  return { date, time };
}

void test("nada entra na agenda antes do sim, e o sim marca uma vez só", async () => {
  const demo = open();
  const { date, time } = await book(demo);
  const asked = demo.asked();
  assert.equal(asked?.kind, "book");
  assert.equal(asked.date, date);
  assert.equal(asked.endMinute - asked.startMinute, 60);
  assert.deepEqual(visitorVisits(demo, date), []);

  assert.match(await reply(demo, "ok"), /Ainda falta a sua confirmação/);
  assert.deepEqual(visitorVisits(demo, date), []);

  assert.match(await reply(demo, "sim"), /^Marcado: Corte \+ barba com .+ às \d\d:00, R\$\s70,00/);
  const [visit, ...others] = visitorVisits(demo, date);
  assert.equal(others.length, 0);
  assert.equal(visit?.professional, asked.professional);
  assert.equal(visit?.startMinute, asked.startMinute);
  assert.equal(visit?.isUnconfirmed, false);
  assert.equal(Number(time.slice(0, 2)) * 60, visit?.startMinute);

  // Repetir o "sim" não marca de novo.
  await demo.say("sim");
  assert.equal(visitorVisits(demo, date).length, 1);
});

void test("quem diz não fica sem horário marcado", async () => {
  const demo = open();
  const { date } = await book(demo);
  assert.match(await reply(demo, "não"), /nada foi marcado/);
  assert.deepEqual(visitorVisits(demo, date), []);
  assert.equal(demo.nextReminder(), null);
});

void test("na véspera sai o lembrete, e o horário espera a resposta", async () => {
  const demo = open();
  const { date } = await book(demo);
  await demo.say("sim");
  const due = demo.nextReminder();
  assert.ok(due);
  const before = demo.lines().length;
  await demo.skipToReminder();
  assert.ok(demo.now() >= due);
  assert.match(demo.lines().at(before)?.text ?? "", /Podemos contar com você\?/);
  assert.equal(visitorVisits(demo, date)[0]?.isUnconfirmed, true);
  assert.equal(demo.asked()?.kind, "attendance");

  assert.match(await reply(demo, "sim"), /^Presença confirmada/);
  assert.equal(visitorVisits(demo, date)[0]?.isUnconfirmed, false);

  // O segundo, duas horas antes, só avisa.
  await demo.skipToReminder();
  assert.match(demo.lines().at(-1)?.text ?? "", /Lembrete do seu horário/);
  assert.equal(demo.nextReminder(), null);
});

void test("remarcar troca o horário, e cancelar o devolve", async () => {
  const demo = open();
  const { date } = await book(demo);
  await demo.say("sim");
  await demo.say("Quero remarcar");
  const another = await demo.freeTime("Corte + barba", { from: "2027-03-12" });
  const [, month, day] = another.date.split("-");
  await demo.say(`dia ${day}/${month} às ${another.time}`);
  const asked = demo.asked();
  assert.equal(asked?.kind, "reschedule");
  assert.equal(visitorVisits(demo, date).length, 1);
  assert.match(await reply(demo, "sim"), /^Remarcado: /);
  assert.deepEqual(visitorVisits(demo, date), []);
  assert.equal(visitorVisits(demo, another.date).length, 1);

  await demo.say("Quero cancelar");
  assert.equal(demo.asked()?.kind, "cancel");
  assert.match(await reply(demo, "sim"), /^Cancelado: /);
  assert.deepEqual(visitorVisits(demo, another.date), []);
  assert.equal(demo.nextReminder(), null);
});

void test("reclamação vai para a equipe com um rascunho, e o robô se cala até o MENU", async () => {
  const demo = open();
  const said = await reply(demo, "Fiquei esperando 40 minutos, péssimo atendimento");
  assert.match(said, /Vou chamar alguém da equipe/);
  assert.equal(demo.waiting()?.reason, "sensitive");
  assert.match(demo.waiting()?.draft ?? "", /Sinto muito/);
  // O rascunho não foi dito ao cliente.
  assert.ok(!demo.lines().some(({ text }) => text.includes("Sinto muito")));

  assert.equal(await reply(demo, "Quero marcar um corte"), "");
  assert.match(await reply(demo, "MENU"), /Como posso ajudar\?/);
  assert.equal(demo.waiting(), null);
});

void test("quem pede uma pessoa ou não é entendido duas vezes também vai para a equipe", async () => {
  const asking = open();
  await asking.say("Quero falar com uma pessoa");
  assert.deepEqual(asking.waiting(), { reason: "requested", isUrgent: false, draft: null });

  const confused = open();
  assert.match(await reply(confused, "xyz abc"), /não entendi/);
  await confused.say("qwe rty");
  assert.equal(confused.waiting()?.reason, "not_understood");
});

void test("responde o que o negócio cadastrou, sem marcar nada", async () => {
  const demo = open();
  assert.match(await reply(demo, "Tem estacionamento?"), /convênio com o estacionamento/);
  assert.match(await reply(demo, "Qual o endereço?"), /Rua do Largo, 120/);
  assert.match(await reply(demo, "Quanto custa a barba?"), /Barba completa: R\$\s35,00, 30 min/);
  assert.match(await reply(demo, "Que horas vocês abrem?"), /domingo: 09:00 às 14:00/);
  assert.equal(demo.visitorAppointments().length, 0);
});

void test("entende o jeito comum de pedir, e não só o nome do serviço", async () => {
  const services: [string, string][] = [
    ["Quero cortar o cabelo", "Corte masculino"],
    ["queria um corte", "Corte masculino"],
    ["corte", "Corte masculino"],
    ["Quero marcar corte de cabelo pro meu filho", "Corte infantil"],
    ["quero cortar o cabelo da criança", "Corte infantil"],
    ["quero fazer a barba", "Barba completa"],
    ["cabelo e barba", "Corte + barba"],
    ["Preciso fazer o cabelo", "Corte masculino"],
    ["dá pra cortar amanhã?", "Corte masculino"],
    ["Quero fazer a barba e cortar o cabelo", "Corte + barba"],
    ["quero platinar o cabelo", "Platinado"],
    ["quero descolorir", "Platinado"],
    ["queria fazer as sobrancelhas", "Sobrancelha"],
  ];
  for (const [text, service] of services) {
    const demo = open();
    await demo.say(text);
    assert.equal(demo.understood().service, service, text);
    assert.equal(demo.understood().goal, "book", text);
  }

  // Tudo em uma frase chega direto à pergunta.
  const demo = open();
  const { date, time } = await demo.freeTime("Corte masculino");
  const [, month, day] = date.split("-");
  await demo.say(`Quero cortar o cabelo dia ${day}/${month} às ${time}, tanto faz com quem`);
  assert.deepEqual(
    { service: demo.asked()?.service, date: demo.asked()?.date },
    { service: "Corte masculino", date },
  );
});

void test("o apelido do serviço não atropela outro assunto", async () => {
  // Preço de "corte" serve para três serviços: vem a tabela, não um palpite.
  assert.match(await reply(open(), "Quanto custa o corte?"), /Corte infantil: .+[^]*Platinado: /);
  assert.match(await reply(open(), "Vocês vendem pomada para cabelo?"), /não entendi/);
  assert.match(await reply(open(), "Por favor"), /não entendi/);
  const curious = open();
  await curious.say("Quero saber se vocês fazem luzes no cabelo");
  assert.equal(curious.understood().service, null);
  const upset = open();
  await upset.say("Meu corte ficou horrível");
  assert.equal(upset.waiting()?.reason, "sensitive");

  // Remarcar não troca o serviço de quem já marcou.
  const demo = open();
  await book(demo);
  await demo.say("sim");
  await demo.say("Quero remarcar o corte");
  assert.equal(demo.understood().goal, "reschedule");
  const another = await demo.freeTime("Corte + barba", { from: "2027-03-12" });
  const [, month, day] = another.date.split("-");
  await demo.say(`dia ${day}/${month} às ${another.time}`);
  assert.equal(demo.asked()?.service, "Corte + barba");
});

void test("quem diz ao lembrete, com as palavras dele, que não vem pode mudar ou cancelar", async () => {
  const reminded = async (text: string) => {
    const demo = open();
    await book(demo);
    await demo.say("sim");
    await demo.skipToReminder();
    return { demo, answer: await reply(demo, text) };
  };
  for (const text of ["Não. Pode ser sexta?", "não, posso ir sexta?", "nao consigo, sexta tem?"]) {
    const { demo, answer } = await reminded(text);
    assert.match(answer, /^Horários livres em sexta-feira/, text);
    assert.equal(demo.understood().goal, "reschedule", text);
  }
  for (const text of ["Não vou conseguir ir.", "tive um imprevisto", "nao consigo ir amanha"]) {
    const { demo } = await reminded(text);
    assert.equal(demo.asked()?.kind, "cancel", text);
  }
  // Sem o lembrete, a mesma data é um pedido novo.
  const demo = open();
  await demo.say("sexta tem?");
  assert.equal(demo.understood().goal, "book");
});

void test("horário tomado não é oferecido: vêm os mais próximos", async () => {
  const demo = open();
  const date = "2027-03-10";
  const taken = demo.sheet(date).find(({ professional }) => professional === "Rafael Costa");
  const [visit] = taken?.visits ?? [];
  assert.ok(visit);
  const time = new Date(visit.startMinute * 60_000).toISOString().slice(11, 16);
  const said = await reply(demo, `Quero cortar com o Rafael dia 10/03 às ${time}`);
  if (/Qual serviço/.test(said)) await demo.say("Corte masculino");
  assert.equal(demo.asked(), null);
  assert.match(demo.lines().at(-1)?.text ?? "", /Não há horário livre em .+ Os mais próximos são:/);
});

void test("a mesma data mostra a mesma agenda, sem horário em cima de horário", () => {
  const [one, other] = [open(), open()];
  // O ID é sorteado; o resto se repete.
  const contents = (demo: typeof one, date: string) =>
    demo.sheet(date).map(({ visits }) => visits.map((visit) => ({ ...visit, id: "" })));
  for (const date of ["2027-03-09", "2027-03-13", "2027-03-14", "2027-03-26"]) {
    const sheet = one.sheet(date);
    assert.deepEqual(contents(one, date), contents(other, date));
    for (const { visits, shift, break: pause } of sheet) {
      for (const [index, { startMinute, endMinute }] of visits.entries()) {
        assert.ok(shift && startMinute >= shift.startMinute && endMinute <= shift.endMinute);
        assert.ok(!pause || endMinute <= pause.startMinute || startMinute >= pause.endMinute);
        assert.ok(startMinute >= (visits[index - 1]?.endMinute ?? 0));
      }
    }
  }
});

void test("no feriado ninguém atende, e a sugestão pula para o próximo dia aberto", async () => {
  const demo = open(new Date("2026-12-24T21:00:00-03:00"));
  assert.ok(demo.isClosed("2026-12-25"));
  assert.equal(demo.openDayFrom("2026-12-25"), "2026-12-26");
  assert.ok(demo.sheet("2026-12-25").every(({ shift, visits }) => !shift && visits.length === 0));
  const { date } = await demo.freeTime("Corte + barba");
  assert.notEqual(date, "2026-12-25");
});

void test("duas conversas abertas não se misturam, nem ao mesmo tempo", async () => {
  const [first, second] = [open(), open()];
  await first.say("Quero marcar um corte");
  assert.equal(first.lines().length, 2);
  assert.equal(second.lines().length, 0);

  await Promise.all([first.say("Rafael"), second.say("oi"), first.say("amanhã"), second.say("1")]);
  const texts = (demo: DemoType) => demo.lines().map(({ from, text }) => `${from}: ${text}`);
  const alone = open();
  for (const text of ["Quero marcar um corte", "Rafael", "amanhã"]) await alone.say(text);
  assert.deepEqual(texts(first), texts(alone));
  assert.equal(second.lines().length, 4);
});

void test("o que a página troca existe no produto, e nenhum SDK vai junto", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  for (const original of ORIGINALS) assert.ok(existsSync(root + original), original);
  const page = await bundle('export * from "../demo/demo.ts";', { minify: true });
  assert.ok(page.length < 450_000, `ficou com ${page.length} letras`);
  assert.doesNotMatch(page, /api\.anthropic\.com|api\.openai\.com|graph\.facebook\.com/);
});
