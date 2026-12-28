import assert from "node:assert/strict";
import { test } from "node:test";
import { clockOf, isoOf, parseIso } from "../src/calendar.ts";
import { exactDate, exactTime, readWhen, type Reading } from "../src/index.ts";
import { waysToSayDay, waysToSayTime } from "./forms.ts";
import { between, pick, randomFrom } from "./random.ts";

const ROUNDS = 6_000;

const BEFORE = [
  ...["", "", "oi, ", "bom dia! ", "Boa tarde, tudo bem? ", "queria marcar ", "tem horário "],
  ...["consegue me encaixar ", "pode ser ", "queria cortar o cabelo ", "Olá, quero agendar "],
  ...[
    "marca pra mim ",
    "oi boa noite tem vaga ",
    "vou querer ",
    "prefiro ",
    "quero fazer a barba ",
  ],
];
const AFTER = [
  "",
  "",
  "?",
  "!",
  " por favor",
  " pfv",
  " tem?",
  ", pode ser?",
  " com o João",
  " 🙏",
  ".",
];
const MIDDLE = [" ", " ", ", ", " - ", "\n", " mais ou menos assim: "];

const shown = (reading: Reading): string => JSON.stringify({ ...reading, mentions: undefined });

/** Um dia e uma hora sorteados, e uma mensagem que os diz. */
function messageFrom(random: () => number) {
  const today = parseIso("2027-01-01") + between(random, 0, 800);
  const day = today + (random() < 0.7 ? between(random, 0, 14) : between(random, 0, 300));
  const minute = 5 * between(random, 84, 251);
  const [said, hour] = [
    pick(random, waysToSayDay(day, today)),
    pick(random, waysToSayTime(minute)),
  ];
  const pair = random() < 0.8 ? [said, hour] : [hour, said];
  const text = pick(random, BEFORE) + pair.join(pick(random, MIDDLE)) + pick(random, AFTER);
  return {
    text,
    today,
    now: { date: isoOf(today), time: "06:30" },
    date: isoOf(day),
    time: clockOf(minute),
  };
}

void test(`${ROUNDS} dias e horas sorteados voltam os mesmos, ditos de qualquer jeito`, () => {
  const random = randomFrom(2027);
  for (let round = 0; round < ROUNDS; round += 1) {
    const { text, now, date, time } = messageFrom(random);
    const reading = readWhen(text, { now });
    const isRight = exactDate(reading) === date && exactTime(reading) === time;
    assert.ok(
      isRight,
      `"${text}" em ${now.date}: esperado ${date} ${time}, lido ${shown(reading)}`,
    );
  }
});

/** Um erro de digitação em uma palavra. Número fica como está: outro número é outro dia. */
function misspell(random: () => number, text: string): string {
  const words = [...text.matchAll(/\p{L}{5,}/gu)];
  if (words.length === 0) return text;
  const { 0: word, index } = pick(random, words);
  const at = between(random, 1, word.length - 2);
  const wrong = pick(random, [
    word.slice(0, at) + word.slice(at + 1),
    word.slice(0, at) + word[at] + word.slice(at),
    word.slice(0, at) + (word[at + 1] ?? "") + (word[at] ?? "") + word.slice(at + 2),
    word.slice(0, at) + pick(random, [..."aeiourst"]) + word.slice(at + 1),
  ]);
  return text.slice(0, index) + wrong + text.slice(index + word.length);
}

void test("um erro de digitação pode deixar o dia sem leitura, mas nunca trocá-lo", () => {
  const random = randomFrom(99);
  let read = 0;
  for (let round = 0; round < ROUNDS; round += 1) {
    const { text, now, date } = messageFrom(random);
    const typed = misspell(random, text);
    const reading = readWhen(typed, { now });
    const found = exactDate(reading);
    if (found === date) read += 1;
    const isUnsure = reading.doubts.some(({ role }) => role === "wanted");
    const isSafe = found === date || found === null || isUnsure;
    assert.ok(isSafe, `"${typed}" em ${now.date}: esperado ${date}, lido ${shown(reading)}`);
  }
  // Se cair, a correção de erros piorou.
  assert.ok(
    read / ROUNDS > 0.9,
    `leu ${((100 * read) / ROUNDS).toFixed(1)}% das mensagens com erro`,
  );
});

const VOCABULARY = [
  ..."não sim posso quero mudar remarcar cancelar para de da do na no em às as das até depois".split(
    " ",
  ),
  ..."antes entre a e ou , . ? ! ( ) - / : hoje amanhã quinta sexta segunda sábado domingo".split(
    " ",
  ),
  ..."semana mês que vem próxima próximo outra essa fim começo meio primeira última dia março".split(
    " ",
  ),
  ..."abril 5 10 15 31 32 3 h horas meia manhã tarde noite cedo umas lá pelas pras quinze três".split(
    " ",
  ),
  ..."menos sem ser trabalho saio meu horário marcado casamento natal carnaval feriado # $ 2027".split(
    " ",
  ),
  ..."quer dizer mesmo todo toda aos de segunda a sexta daqui dias semanas constructor".split(" "),
];

void test("qualquer amontoado de palavras dá uma leitura coerente", () => {
  const random = randomFrom(7);
  const now = { date: "2027-03-03", time: "14:20" };
  for (let round = 0; round < ROUNDS; round += 1) {
    const words = Array.from({ length: between(random, 1, 14) }, () => pick(random, VOCABULARY));
    const text = words.join(pick(random, [" ", " ", "  ", ""]));
    const reading = readWhen(text, { now });
    const wrong = `"${text}" deu ${shown(reading)}`;
    let end = 0;
    for (const mention of reading.mentions) {
      assert.equal(text.slice(mention.start, mention.end), mention.text, wrong);
      assert.ok(mention.start >= end && mention.end > mention.start, wrong);
      end = mention.end;
    }
    for (const { day, hours } of [...reading.wanted, ...reading.unwanted, ...reading.current]) {
      assert.ok(day !== null || hours !== null, wrong);
      if (day?.to) assert.ok(day.from <= day.to, wrong);
      if (hours) assert.ok(hours.from <= hours.to, wrong);
    }
    for (const { kind, choices, question, text: quoted } of reading.doubts) {
      assert.ok(question.endsWith("?") && quoted !== "", wrong);
      const count = kind === "does_not_exist" ? 0 : kind === "already_passed" ? 1 : 2;
      assert.ok(choices.length >= count, wrong);
      assert.equal(new Set(choices).size, choices.length, wrong);
    }
  }
});

void test("maiúscula e acento não mudam a leitura", () => {
  const random = randomFrom(31);
  const options = (reading: Reading) => ({
    ...reading,
    mentions: [],
    doubts: reading.doubts.length,
  });
  for (let round = 0; round < 1_000; round += 1) {
    const { text, now } = messageFrom(random);
    const expected = options(readWhen(text, { now }));
    const withoutAccents = text.normalize("NFD").replace(/\p{M}/gu, "");
    for (const other of [text.toUpperCase(), text.normalize("NFD"), withoutAccents]) {
      assert.deepEqual(options(readWhen(other, { now })), expected, other);
    }
  }
});
