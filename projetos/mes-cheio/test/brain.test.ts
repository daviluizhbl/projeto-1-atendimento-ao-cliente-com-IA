import assert from "node:assert/strict";
import { test } from "node:test";
import { randomFrom } from "../../comum/sorteio.ts";
import {
  freshMind,
  hear,
  open,
  react,
  type Context,
  type Goal,
  type Mind,
  type Traits,
} from "../src/brain.ts";
import { instantOf } from "../src/local.ts";
import { PLANS, shopFrom } from "../src/plans.ts";
import type { Saying, Visit } from "../src/reading.ts";
import { professionalNamed, serviceNamed } from "../src/rules.ts";

const MONDAY = "2027-03-01";
const THURSDAY = "2027-03-04";
const now = instantOf(MONDAY, 9 * 60);
const at = (date: string, hours: number, minutes = 0) => instantOf(date, hours * 60 + minutes);

const shop = shopFrom(PLANS.barbearia, randomFrom(1));
const cut = serviceNamed(shop, "Corte masculino");
const rafael = professionalNamed(shop, "Rafael Costa");
assert.ok(cut && rafael);

/** Responde sempre com o número, sem agradecer nem mudar de ideia: o que ela faz é só o que quer. */
const PLAIN: Traits = { numbers: 1, direct: 0, polite: 0, fickle: 0, ignores: 0 };
const contextWith = (traits: Partial<Traits> = {}, seed = 1): Context => ({
  now,
  random: randomFrom(seed),
  traits: { ...PLAIN, ...traits },
  isOpen: (instant) => instant >= at(THURSDAY, 9) && instant < at(THURSDAY, 20),
  shop,
});

const wanting = (goal: Goal | null, others: Partial<Mind> = {}): Mind => ({
  ...freshMind(),
  goal,
  ...others,
});
const toBook = (date: string | null = THURSDAY, minute: number | null = 15 * 60): Goal => ({
  kind: "book",
  service: cut,
  professional: rafael,
  wish: { date, minute },
});
const visitAt = (instant: number, service = cut.name): Visit => ({
  service,
  professional: rafael.name,
  at: instant,
});
const numbered = <Value>(values: Value[]) =>
  values.map((value, index) => ({ number: index + 1, label: String(value), value }));
const summaryOf = (visit: Visit, cents = cut.cents): Saying => ({
  kind: "summary",
  change: { kind: "book", visit, cents },
});
const MENU: Saying = {
  kind: "paths",
  intro: "Como posso ajudar?",
  choices: numbered(["book", "reschedule", "cancel", "human"] as const),
};
const TIMES: Saying = {
  kind: "times",
  date: THURSDAY,
  choices: numbered([at(THURSDAY, 9), at(THURSDAY, 15), at(THURSDAY, 18)]),
};

void test("segue a conversa inteira até o sim, e aceita só o que leu", () => {
  const mind = wanting(toBook());
  const context = contextWith();
  const answers = (...sayings: Saying[]) => react(mind, sayings, context);
  assert.deepEqual(answers(MENU).says, ["1"]);
  const services = numbered(
    ["Barba completa", cut.name].map((name) => ({ name, cents: 1, minutes: 30 })),
  );
  assert.deepEqual(answers({ kind: "services", choices: services }).says, ["2"]);
  const people = numbered([rafael.name, "Bruno Dias", null]);
  assert.deepEqual(answers({ kind: "professionals", choices: people }).says, ["1"]);
  const days: Saying = {
    kind: "days",
    fullDate: null,
    choices: numbered([MONDAY, THURSDAY]),
  };
  assert.deepEqual(answers(days).says, ["2"]);
  assert.deepEqual(answers(TIMES).says, ["2"]);

  const visit = visitAt(at(THURSDAY, 15));
  const yes = answers(summaryOf(visit));
  assert.deepEqual(yes.accepts, { kind: "book", visit, cents: cut.cents });
  assert.equal(yes.says.length, 1);

  const end = answers({ kind: "booked", visit, cents: cut.cents });
  assert.deepEqual([end.says, end.odd, mind.goal, mind.visits], [[], [], null, [visit]]);
});

void test("o que não bate com o que ela quer é estranho, e ela diz não", () => {
  const wrongs: [Saying, RegExp][] = [
    [summaryOf(visitAt(at(THURSDAY, 15), "Barba completa")), /quer Corte masculino/],
    [summaryOf(visitAt(at(THURSDAY, 16))), /escolheu 2027-03-04 15:00/],
    [summaryOf(visitAt(at(THURSDAY, 15)), cut.cents + 1), /preço/],
  ];
  for (const [summary, detail] of wrongs) {
    const mind = wanting(toBook(), { chosen: { at: at(THURSDAY, 15) } });
    const { odd, accepts, says } = react(mind, [summary], contextWith());
    assert.match(odd[0]?.detail ?? "", detail);
    assert.equal(accepts, undefined);
    assert.equal(says.length, 1);
  }
});

void test("depois do não, corrige por escrito o que o robô entendeu errado", () => {
  const mind = wanting(toBook());
  const context = contextWith();
  react(mind, [summaryOf(visitAt(at(THURSDAY, 15), "Barba completa"))], context);
  const next: Saying = {
    kind: "paths",
    intro: "Tudo bem. O que você prefere?",
    choices: numbered(["same_day", "other_day", "human"] as const),
  };
  assert.deepEqual(react(mind, [next], context).says, ["corte masculino"]);
});

void test("quem desiste com um não, obrigado espera que o robô entenda", () => {
  const next: Saying = {
    kind: "paths",
    intro: "Tudo bem, nada foi marcado. O que você prefere?",
    choices: numbered(["same_day", "other_day", "human"] as const),
  };
  const leaving = Array.from({ length: 100 }, (_, seed) => {
    const mind = wanting(toBook());
    react(mind, [next], contextWith({}, seed));
    return mind;
  }).filter(({ isLeaving }) => isLeaving);
  assert.ok(leaving.length > 3);
  for (const [index, mind] of leaving.entries()) {
    assert.equal(mind.goal, null);
    const isUnderstood = index % 2 === 0;
    const reply: Saying[] = isUnderstood
      ? [{ kind: "goodbye" }]
      : [{ kind: "misunderstood" }, MENU];
    const { odd, says } = react(mind, reply, contextWith());
    assert.deepEqual([odd.length, says], [isUnderstood ? 0 : 1, []]);
  }
});

void test("uma pergunta fora do assunto a leva de volta ao menu, e só conta se nada a explica", () => {
  const visit = visitAt(at(THURSDAY, 15));
  const days: Saying = { kind: "days", fullDate: null, choices: numbered([THURSDAY]) };
  const cancel: Goal = { kind: "cancel", visit };
  const astonished = react(wanting(cancel), [days], contextWith());
  assert.deepEqual(astonished.says, ["menu"]);
  assert.match(astonished.odd[0]?.detail ?? "", /perguntou o dia/);

  // Ela escreveu com erro, ou o robô acabou de dizer que não entendeu.
  const excused = react(wanting(cancel, { isExcused: true }), [days], contextWith());
  assert.deepEqual([excused.says, excused.odd], [["menu"], []]);
  const lost = react(wanting(cancel), [{ kind: "misunderstood" }, days], contextWith());
  assert.deepEqual(lost.odd, []);
});

void test("o robô entendeu outro dia, ou outro horário", () => {
  const otherDay = wanting(toBook(), { chosen: { date: "2027-03-05" } });
  const day = react(otherDay, [TIMES], contextWith());
  assert.equal(day.odd[0]?.rule, "o robô entendeu outro dia");

  const otherTime = wanting(toBook(), { chosen: { at: at(THURSDAY, 15) } });
  const nearest: Saying = {
    kind: "nearest",
    wanted: at(THURSDAY, 3),
    choices: numbered([at(THURSDAY, 9)]),
  };
  const time = react(otherTime, [nearest], contextWith());
  assert.equal(time.odd[0]?.rule, "o robô entendeu outro horário");
});

void test("pergunta que já teve desfecho na mesma leva não espera resposta", () => {
  const visit = visitAt(at(THURSDAY, 15));
  const mind = wanting(toBook());
  const { says } = react(
    mind,
    [summaryOf(visit), { kind: "booked", visit, cents: cut.cents }],
    contextWith(),
  );
  assert.deepEqual([says, mind.visits], [[], [visit]]);
});

void test("com a equipe na conversa, ela para de responder ao robô", () => {
  const mind = wanting(toBook());
  assert.deepEqual(react(mind, [{ kind: "handoff" }, MENU], contextWith()).says, []);
  assert.equal(mind.withTeam, true);
});

void test("o lembrete de um horário que ela não conhece é estranho", () => {
  const visit = visitAt(at(THURSDAY, 15));
  const asked: Saying[] = [{ kind: "attendance", visit }];
  assert.equal(react(wanting(null), asked, contextWith()).odd.length, 1);
  assert.equal(react(wanting(null, { visits: [visit] }), asked, contextWith()).odd.length, 0);
});

void test("o lembrete antigo de um horário que já mudou não a engana", () => {
  const [old, moved] = [visitAt(at(THURSDAY, 15)), visitAt(at("2027-03-05", 10))];
  const asked: Saying = { kind: "attendance", visit: old, sentAt: now - 60_000 };
  const notice: Saying = { kind: "notice", change: "rescheduled", visit: moved, sentAt: now };

  // Contaram por telefone depois que ele saiu.
  const phoned = wanting(null, { visits: [moved], told: [{ gone: old, gained: moved, at: now }] });
  const quiet = react(phoned, [asked], contextWith());
  assert.deepEqual([quiet.says, quiet.odd, phoned.visits], [[], [], [moved]]);

  // Leu os dois avisos juntos: vale o último.
  for (let seed = 1; seed <= 40; seed += 1) {
    const mind = wanting(null, { visits: [old] });
    const { accepts, odd } = react(mind, [asked, notice], contextWith({}, seed));
    assert.deepEqual([mind.visits, accepts, odd], [[moved], undefined, []]);
  }
});

/** O que cem pessoas fazem ao ler este aviso. */
const crowdReading = (notice: Saying, others: Partial<Mind> = {}) =>
  Array.from({ length: 100 }, (_, seed) => {
    const mind = wanting(null, { ...others });
    return { mind, ...react(mind, [notice], contextWith({}, seed)) };
  });

void test("a um aviso, a maioria não responde; uns agradecem, e uns poucos não podem", () => {
  const [old, moved] = [visitAt(at(THURSDAY, 15)), visitAt(at("2027-03-05", 10))];
  const rescheduled: Saying = { kind: "notice", change: "rescheduled", visit: moved, sentAt: now };
  const crowd = crowdReading(rescheduled, { visits: [old] });
  const silent = crowd.filter(({ says }) => says.length === 0);
  const refusing = crowd.filter(({ mind }) => mind.goal !== null);
  assert.ok(silent.length > 40 && refusing.length > 5);
  for (const { mind, expects } of refusing) {
    assert.ok(expects && (mind.goal?.kind === "cancel" || mind.goal?.kind === "reschedule"));
    assert.deepEqual(mind.goal.visit, moved);
  }

  // Já tinham combinado por telefone: ninguém volta atrás.
  const told = [{ gone: old, gained: moved, at: now }];
  const agreed = crowdReading(rescheduled, { visits: [moved], told });
  assert.ok(agreed.every(({ mind }) => mind.goal === null));

  // O cancelamento convida a marcar outro.
  const cancelled: Saying = { kind: "notice", change: "cancelled", visit: old, sentAt: now };
  const again = crowdReading(cancelled, { visits: [old] }).filter(({ mind }) => mind.goal);
  assert.ok(again.length > 5);
  assert.ok(again.every(({ mind }) => mind.goal?.kind === "book"));
});

void test("com dois horários do mesmo serviço, o aviso de mudança obriga a adivinhar", () => {
  const [first, second, moved] = [at(THURSDAY, 15), at("2027-03-08", 10), at("2027-03-09", 10)];
  const notice: Saying = { kind: "notice", change: "rescheduled", visit: visitAt(moved) };
  const mind = wanting(null, { visits: [visitAt(first), visitAt(second)] });
  const { odd } = react(mind, [notice], contextWith());
  assert.equal(odd[0]?.rule, "aviso de mudança não diz qual horário mudou");
  assert.ok(mind.isGuessing);
  // Supõe que foi o mais perto do novo, e pode não ter sido.
  assert.deepEqual(mind.visits, [visitAt(first), visitAt(moved)]);

  const single = wanting(null, { visits: [visitAt(first)] });
  assert.deepEqual(react(single, [notice], contextWith()).odd, []);
  assert.equal(single.isGuessing, false);
});

void test("o robô que devolve o menu a quem respondia a um aviso não ouviu", () => {
  const rule = "o robô não entendeu a resposta a um aviso";
  const answering = (sayings: Saying[], others: Partial<Mind> = {}) =>
    react(wanting(null, { replied: "não posso", ...others }), sayings, contextWith()).odd;
  assert.equal(answering([MENU])[0]?.rule, rule);
  assert.equal(answering([{ kind: "misunderstood" }, MENU])[0]?.rule, rule);
  assert.deepEqual(answering([{ kind: "goodbye" }]), []);
  // Escreveu com erro, ou começou outro assunto.
  assert.deepEqual(answering([MENU], { isExcused: true }), []);
  // Respondeu com um áudio.
  assert.deepEqual(answering([{ kind: "unreadable" }, MENU]), []);
  const mind = wanting(toBook(), { replied: "ok" });
  open(mind, contextWith());
  assert.deepEqual(react(mind, [MENU], contextWith()).odd, []);
});

void test("sem paciência, liga ou larga, e nunca continua no robô", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const mind = wanting(toBook(), { patience: 0.5 });
    const { calls, says } = react(mind, [{ kind: "misunderstood" }, MENU], contextWith({}, seed));
    assert.ok(calls ? mind.goal !== null : mind.goal === null);
    assert.ok(!says.includes("1"));
  }
});

void test("quem quer uma hora que cabe nas duas metades do dia diz qual é", () => {
  // A barbearia do teste abre das 9 às 20: 8 é da manhã, mas 8 da noite já fechou.
  const said = (minute: number): string[] =>
    Array.from({ length: 200 }, (_, seed) => {
      const mind = wanting(toBook(THURSDAY, minute));
      const [text = ""] = open(mind, contextWith({ direct: 1 }, seed)).says;
      return mind.chosen.at === undefined ? "" : text;
    }).filter(Boolean);
  const early = said(8 * 60);
  assert.ok(early.length > 20 && early.every((text) => /da manhã/.test(text)), early[0]);
  const night = said(2 * 60 + 30);
  assert.ok(night.length > 20 && night.every((text) => /da madrugada/.test(text)), night[0]);
  // Às 10 só pode ser de manhã, porque às 22 está fechado.
  assert.ok(said(10 * 60).some((text) => !/da manhã/.test(text)));
});

void test("o que ela quer acompanha o horário que a equipe mudou", () => {
  const [old, moved] = [visitAt(at(THURSDAY, 15)), visitAt(at("2027-03-05", 10))];
  const other = visitAt(at("2027-03-08", 11), "Barba completa");
  const cancel: Goal = { kind: "cancel", visit: old };

  const mind = wanting(cancel, { visits: [old, other] });
  hear(mind, { gone: old, gained: moved }, now);
  assert.deepEqual([mind.visits, mind.goal], [[moved, other], { kind: "cancel", visit: moved }]);

  // Se o horário sumiu, não há mais o que cancelar.
  hear(mind, { gone: moved }, now);
  assert.deepEqual([mind.visits, mind.goal], [[other], null]);

  // O que ela queria era sobre outro horário: nada muda.
  const elsewhere = wanting({ kind: "cancel", visit: other }, { visits: [old, other] });
  hear(elsewhere, { gone: old }, now);
  assert.deepEqual(elsewhere.goal, { kind: "cancel", visit: other });

  // Ganhou um horário no balcão: não deixa de querer o que queria.
  const booking = wanting(toBook());
  hear(booking, { gained: moved }, now);
  assert.deepEqual([booking.visits, booking.goal], [[moved], toBook()]);
});

void test("o que ela ia mudar já passou: não há mais o que pedir", () => {
  const past = visitAt(at(MONDAY, 8));
  const mind = wanting({ kind: "cancel", visit: past }, { visits: [past] });
  assert.deepEqual(react(mind, [MENU], contextWith()).says, []);
  assert.equal(mind.goal, null);
});

void test("quem lê o resumo depois da hora marcada diz não, e não estranha", () => {
  const past = visitAt(at(MONDAY, 8));
  const wish = { date: THURSDAY, minute: null };
  const mind = wanting({ kind: "reschedule", visit: past, wish }, { visits: [past] });
  const change = { kind: "reschedule" as const, from: past, to: visitAt(at(THURSDAY, 9)) };
  const { says, accepts, odd } = react(mind, [{ kind: "summary", change }], contextWith());
  assert.deepEqual([says.length, accepts, odd], [1, undefined, []]);
});
