import assert from "node:assert/strict";
import { test } from "node:test";
import { randomFrom } from "../../comum/sorteio.ts";
import { clockOf, instantOf, localOf } from "../src/local.ts";
import { PLANS, shopFrom, type PlanName } from "../src/plans.ts";
import {
  LATEST,
  professionalNamed,
  rangeOf,
  Rules,
  serviceNamed,
  type Busy,
} from "../src/rules.ts";
import { HOUR, MINUTE } from "../src/timeline.ts";

const MONDAY = "2027-03-01";
const now = instantOf(MONDAY, 8 * 60);

const open = (name: PlanName) => {
  const shop = shopFrom(PLANS[name], randomFrom(1));
  const rules = new Rules(shop);
  const service = (serviceName: string) => {
    const found = serviceNamed(shop, serviceName);
    assert.ok(found, serviceName);
    return found;
  };
  const person = (personName: string) => {
    const found = professionalNamed(shop, personName);
    assert.ok(found, personName);
    return found.id;
  };
  return { shop, rules, service, person };
};

const clocks = (instants: Iterable<number>): string[] =>
  [...instants].map((instant) => clockOf(localOf(instant).minute));

void test("a grade recomeça na volta do almoço", () => {
  const { rules, person, service } = open("clinica");
  const helena = person("Helena Prado");
  const starts = clocks(rules.gridOf(helena, MONDAY, now));
  assert.equal(starts[0], "07:00");
  assert.ok(starts.includes("11:45") && !starts.includes("12:00"));
  assert.deepEqual(starts.slice(20, 23), ["13:10", "13:25", "13:40"]);

  // Sessão de 50 min mais 10 de intervalo: a última da manhã começa às 11:00.
  const wish = { service: service("Sessão de fisioterapia"), professionalId: helena };
  const openings = clocks(rules.openings(wish, MONDAY, now, []).keys());
  assert.ok(openings.includes("11:00") && !openings.includes("11:15"));
  assert.equal(openings.at(-1), "14:55");
});

void test("o intervalo de depois também precisa caber, e o ocupado some da lista", () => {
  const { rules, person, service } = open("barbearia");
  const rafael = person("Rafael Costa");
  const bleach = { service: service("Platinado"), professionalId: rafael };
  // Das 13h às 18h, 130 minutos: o último cabe às 15:45.
  assert.equal(clocks(rules.openings(bleach, MONDAY, now, []).keys()).at(-1), "15:45");

  const busy: Busy[] = [
    { professionalId: rafael, from: instantOf(MONDAY, 600), to: instantOf(MONDAY, 630) },
  ];
  const cut = { service: service("Corte masculino"), professionalId: rafael };
  const openings = clocks(rules.openings(cut, MONDAY, now, busy).keys());
  assert.ok(openings.includes("09:30") && openings.includes("10:30"));
  assert.ok(
    !openings.includes("09:45") && !openings.includes("10:00") && !openings.includes("10:15"),
  );
});

void test("virar a meia-noite: o atendimento passa de um dia para o outro", () => {
  const { rules, person, service } = open("estudio");
  const dante = person("Dante Reis");
  const friday = "2027-03-05";
  const wish = { service: service("Tatuagem pequena"), professionalId: dante };
  const starts = clocks(rules.openings(wish, friday, now, []).keys());
  assert.ok(starts.includes("23:30") && starts.includes("23:45"));
  // De quarta para quinta também; no domingo, ele só trabalha até as 3h.
  assert.equal(clocks(rules.openings(wish, "2027-03-07", now, []).keys()).at(-1), "01:45");
  assert.deepEqual(
    rules.problems(
      { professionalId: dante, service: wish.service, at: instantOf(friday, 23 * 60 + 30) },
      "customer",
      now,
    ),
    [],
  );
});

void test("feriado, bloqueio e turno novo valem a partir de quando foram feitos", () => {
  const { rules, person, service } = open("barbearia");
  const rafael = person("Rafael Costa");
  const cut = service("Corte masculino");
  const ask = (date: string, at: number) =>
    rules.openings({ service: cut, professionalId: rafael }, date, at, []).size;
  assert.equal(ask("2027-03-26", now), 0);

  const later = now + HOUR;
  const afternoon = { from: instantOf("2027-03-02", 780), to: instantOf("2027-03-02", 1080) };
  const before = ask("2027-03-02", now);
  rules.block({ id: "b", professionalId: rafael, ...afternoon, affected: new Set() }, later);
  assert.equal(ask("2027-03-02", now), before);
  assert.equal(ask("2027-03-02", later), 11);
  rules.unblock("b", later + HOUR);
  assert.equal(ask("2027-03-02", later + HOUR), before);

  rules.close({ id: "f", date: "2027-03-03", affected: new Set() }, later);
  assert.ok(ask("2027-03-03", now) > 0);
  assert.equal(ask("2027-03-03", later), 0);

  rules.changeRota(
    {
      professionalId: rafael,
      shifts: [{ weekday: 4, from: 540, to: 600 }],
      breaks: [],
      affected: new Set(),
    },
    later,
  );
  assert.ok(ask("2027-03-04", now) > 3);
  assert.equal(ask("2027-03-04", later), 3);
});

void test("quem já estava marcado quando a regra mudou continua valendo", () => {
  const { rules, person, service } = open("barbearia");
  const rafael = person("Rafael Costa");
  const [later, tuesday] = [now + HOUR, "2027-03-02"];
  const asked = (id?: string) => ({
    id,
    professionalId: rafael,
    service: service("Corte masculino"),
    at: instantOf(tuesday, 15 * 60),
  });
  const problems = (id?: string) => rules.problems(asked(id), "staff", later);
  assert.deepEqual(problems(), []);

  const affected = new Set(["antigo"]);
  const afternoon = { from: instantOf(tuesday, 14 * 60), to: instantOf(tuesday, 18 * 60) };
  rules.block({ id: "b", professionalId: rafael, ...afternoon, affected }, later);
  assert.deepEqual(problems("antigo"), []);
  assert.deepEqual(problems("novo"), ["em horário bloqueado"]);
  rules.unblock("b", later);

  rules.close({ id: "f", date: tuesday, affected }, later);
  assert.deepEqual(problems("antigo"), []);
  assert.deepEqual(problems("novo"), ["fora do expediente"]);
  rules.reopen("f", later);

  const shifts = [{ weekday: 2, from: 9 * 60, to: 12 * 60 }];
  rules.changeRota({ professionalId: rafael, shifts, breaks: [], affected }, later);
  assert.deepEqual(problems("antigo"), []);
  assert.deepEqual(problems("novo"), ["fora do expediente"]);
  assert.deepEqual(problems(), ["fora do expediente"]);
});

void test("na correria, vale a regra lida no começo, e o relógio de quem grava", () => {
  const { rules, person, service } = open("barbearia");
  const rafael = person("Rafael Costa");
  const tuesday = "2027-03-02";
  const asked = {
    professionalId: rafael,
    service: service("Corte masculino"),
    at: instantOf(tuesday, 15 * 60),
  };
  const closedAt = now + 500;
  rules.close({ id: "f", date: tuesday, affected: new Set() }, closedAt);
  assert.deepEqual(rules.problems(asked, "staff", now + 900), ["fora do expediente"]);
  // A transação começou antes de o dia fechar, e o turno que ela leu ainda valia.
  assert.deepEqual(rules.problems(asked, "staff", now + 900, now + 400), []);
  // Já o passado se mede por quem grava.
  assert.deepEqual(rules.problems(asked, "staff", asked.at + HOUR, now + 400), ["no passado"]);
});

void test("a conferência vê o que outra tarefa gravou com o relógio logo adiante", () => {
  const { rules, person, service } = open("barbearia");
  const tuesday = "2027-03-02";
  const wish = { service: service("Corte masculino"), professionalId: person("Rafael Costa") };
  const ask = (rulesAt?: number) => rules.openings(wish, tuesday, now + 500, [], rulesAt).size;
  rules.close({ id: "f", date: tuesday, affected: new Set() }, now);
  assert.equal(ask(), 0);
  assert.equal(ask(LATEST), 0);
  // O robô respondeu às +500 na leva de depois desta, e o dia já estava aberto.
  rules.reopen("f", now + 800);
  assert.equal(ask(), 0);
  assert.ok(ask(LATEST) > 0);
});

void test("cada regra do cliente é cobrada, e a equipe só responde ao expediente", () => {
  const { rules, person, service } = open("clinica");
  const helena = person("Helena Prado");
  const checkup = service("Avaliação");
  const at = (date: string, minute: number) => ({
    professionalId: helena,
    service: checkup,
    at: instantOf(date, minute),
  });
  assert.deepEqual(rules.problems(at(MONDAY, 540), "customer", now), ["sem a antecedência mínima"]);
  assert.deepEqual(rules.problems(at(MONDAY, 540), "staff", now), []);
  assert.deepEqual(rules.problems(at("2027-03-02", 545), "customer", now), ["fora da grade"]);
  assert.deepEqual(rules.problems(at("2027-03-02", 700), "customer", now), [
    "fora do expediente",
    "fora da grade",
  ]);
  assert.deepEqual(rules.problems(at("2027-05-10", 540), "customer", now), ["longe demais"]);
  assert.deepEqual(
    rules.problems({ ...at("2027-03-02", 540), service: service("Acupuntura") }, "customer", now),
    ["com quem não faz o serviço"],
  );
  assert.deepEqual(rules.problems(at(MONDAY, 420), "staff", now + HOUR), ["no passado"]);
  const { from, to } = rangeOf(at(MONDAY, 540).at, checkup);
  assert.equal(to - from, 70 * MINUTE);
});
