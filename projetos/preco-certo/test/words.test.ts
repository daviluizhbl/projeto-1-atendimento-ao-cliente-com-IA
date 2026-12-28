import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { between, pick, randomFrom } from "../../quando/test/random.ts";
import { exact, money, whole } from "../../comum/numero.ts";
import {
  problemOf,
  readForm,
  SIZES,
  START,
  START_CHOICES,
  type Choices,
  type Fields,
} from "../src/form.ts";
import { leversFor } from "../src/levers.ts";
import { perClient, rivalsFor } from "../src/model.ts";
import { MODELS, RECEIVING } from "../src/research.ts";
import * as words from "../src/words.ts";

const plain = (text: string) => text.replaceAll("\u00a0", " ");

/** Tudo o que a página diz para estes números. */
function saidFor(fields: Fields, choices: Choices): string[] {
  const asked = readForm(fields, choices);
  const levers = leversFor(fields, choices);
  const rivals = rivalsFor(asked.team);
  const part = perClient(asked.plan, asked.clients);
  return [
    words.headline(part.left),
    words.deck(asked),
    ...words.tagsFor(asked).map(({ price, words: more }) => `${exact(price)} ${more}`),
    ...Object.values(words.detailsOf(asked, choices)),
    words.leversTitle(levers),
    ...levers.map(({ label, delta }) => `${label}: ${words.deltaOf(delta)}`),
    ...[words.sizesTitle(asked), words.sizesText(asked)],
    ...[words.clientsTitle(asked), words.clientsText(asked)],
    words.aiTitle(part.ai),
    ...[words.marketTitle(asked.team, rivals), words.marketText(asked.plan.price, rivals)],
    words.summary(asked, choices),
  ].map(plain);
}

void test("a página abre dizendo que o preço de exemplo não paga o negócio de três pessoas", () => {
  const said = saidFor(START, START_CHOICES);
  assert.equal(said[0], "Por este preço, cada assinante dá R$ 8,91 de prejuízo");
  assert.match(said[1] ?? "", /^São 20 assinantes, cada um com 3 profissionais e 450 horários/);
  assert.deepEqual(said.slice(2, 4), ["R$ 99 paga as contas", "R$ 259 deixa R$ 3.000 por mês"]);
  assert.ok(said.includes("O que mais muda a conta é quem paga a Meta"));
  assert.ok(said.includes("A R$ 89, o assinante dá lucro até 411 horários por mês"));
});

void test("o preço das etiquetas cumpre o que elas dizem, e um real a menos não cumpre", () => {
  for (const size of SIZES) {
    const { plan, clients, goal } = readForm({ ...START, ...size }, START_CHOICES);
    const [even, living] = words.tagsFor(readForm({ ...START, ...size }, START_CHOICES));
    assert.ok(even && living, size.name);
    const leftAt = (price: number) => perClient({ ...plan, price }, clients).left * clients;
    assert.ok(leftAt(even.price) >= 0 && leftAt(even.price - 1) < 0, size.name);
    assert.ok(leftAt(living.price) >= goal && leftAt(living.price - 1) < goal, size.name);
  }
});

void test("com qualquer conta que o formulário aceita, nenhuma frase sai quebrada", () => {
  const random = randomFrom(4);
  const typed = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  let checked = 0;
  for (let round = 0; round < 400; round += 1) {
    const upTo = (highest: number) => typed(Math.round(random() ** 4 * highest));
    const fields: Fields = {
      ...START,
      ...{ price: typed(1 + random() ** 3 * 900), team: typed(between(random, 1, 20)) },
      ...{ bookings: typed(1 + Math.round(random() ** 3 * 6_000)), goal: upTo(20_000) },
      ...{ clients: typed(1 + Math.round(random() ** 4 * 800)), byRobot: upTo(100) },
      ...{ messages: typed(between(random, 1, 12)), questions: upTo(200) },
      reminders: typed(between(random, 0, 4)),
    };
    const choices: Choices = {
      ...{ model: pick(random, MODELS).id, receiving: pick(random, RECEIVING).id },
      payer: pick(random, ["me", "client"]),
    };
    if (problemOf(fields)) continue;
    checked += 1;
    for (const said of saidFor(fields, choices)) {
      const context = `${said}\n${JSON.stringify({ fields, choices })}`;
      assert.doesNotMatch(said, /NaN|undefined|null|Infinity|\[object/, context);
      // O número um concorda com o que vem depois dele.
      assert.doesNotMatch(said, /(^|[^\d.,])1 [a-zà-ú]+(s|is) /, context);
      assert.doesNotMatch(plain(said), /(são|precisos|sobram|pedem) (R\$ )?1(?![\d.])/, context);
      assert.doesNotMatch(said, / {2}|\.\.| ,| \./, context);
      // Prejuízo já é palavra negativa.
      assert.doesNotMatch(said, /[-−]\s?R\$ [\d.,]+ de prejuízo|-\s?R\$/, context);
    }
  }
  assert.ok(checked > 300, `${checked} contas`);
});

void test("dinheiro e número saem como se escreve no Brasil", () => {
  const written = [money(8.914), money(47.98), money(-182.2), money(-0.001), exact(240.32)];
  assert.deepEqual(written.map(plain), ["R$ 8,91", "R$ 48", "−R$ 182", "R$ 0", "R$ 240,32"]);
  assert.equal(whole(1_234.4), "1.234");
  assert.deepEqual([12.3, -5, 0].map(words.deltaOf).map(plain), [
    ...["+ R$ 12,30", "− R$ 5", "não muda"],
  ]);
});

void test("a tabela do README é a da conta de hoje", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  for (const size of SIZES) {
    const asked = readForm({ ...START, team: size.team, bookings: size.bookings }, START_CHOICES);
    const { left } = perClient(asked.plan, asked.clients);
    const result = left < 0 ? `prejuízo de ${money(-left)}` : words.remains(left);
    const prices = words.tagsFor(asked).map(({ price }) => exact(price));
    const row = `| ${[size.name, size.bookings, result, ...prices].map(plain).join(" | ")} |`;
    assert.ok(readme.includes(row), `Falta no README: ${row}`);
  }
});
