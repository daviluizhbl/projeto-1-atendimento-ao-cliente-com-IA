import assert from "node:assert/strict";
import { test } from "node:test";
import { instantOf } from "../src/local.ts";
import { read, type Saying } from "../src/reading.ts";

const now = instantOf("2027-03-01", 9 * 60);
const kinds = (text: string) => read(text, now).map(({ kind }) => kind);
const only = (text: string): Saying => {
  const sayings = read(text, now);
  assert.equal(sayings.length, 1, JSON.stringify(sayings));
  return sayings[0] as Saying;
};

const cut = {
  service: "Corte + barba",
  professional: "Bruno Dias",
  at: instantOf("2027-03-04", 600),
};

void test("o cumprimento e o menu", () => {
  const text = `Olá! Aqui é o atendimento automático de Barbearia Navalha. Meu nome é Nico.

Como posso ajudar?

1. Agendar
2. Remarcar
3. Cancelar
4. Falar com atendente`;
  const [greeting, menu] = read(text, now);
  assert.deepEqual(greeting, {
    kind: "greeting",
    business: "Barbearia Navalha",
    assistant: "Nico",
  });
  assert.equal(menu?.kind, "paths");
  assert.deepEqual(menu?.kind === "paths" && menu.choices.map(({ value }) => value), [
    "book",
    "reschedule",
    "cancel",
    "human",
  ]);
});

void test("as listas do caminho de marcar", () => {
  assert.deepEqual(
    only(
      "Qual serviço você quer?\n\n1. Corte + barba: R$ 70,00, 60 min\n2. Progressiva: R$ 1.390,00, 240 min",
    ),
    {
      kind: "services",
      choices: [
        {
          number: 1,
          label: "Corte + barba: R$ 70,00, 60 min",
          value: { name: "Corte + barba", cents: 7000, minutes: 60 },
        },
        {
          number: 2,
          label: "Progressiva: R$ 1.390,00, 240 min",
          value: { name: "Progressiva", cents: 139000, minutes: 240 },
        },
      ],
    },
  );
  const team = only("Com quem você prefere?\n\n1. Tanto faz\n2. Bruno Dias");
  assert.deepEqual(team.kind === "professionals" && team.choices.map(({ value }) => value), [
    null,
    "Bruno Dias",
  ]);
  const days = only(
    "Para que dia?\n\n1. segunda-feira, 01/03\n2. sábado, 06/03\n\nOu escreva outro dia, como 22/03.",
  );
  assert.deepEqual(days.kind === "days" && days.choices.map(({ value }) => value), [
    "2027-03-01",
    "2027-03-06",
  ]);
  const full = only(
    "Não há horário livre em terça-feira, 02/03. Para que dia?\n\n1. sábado, 06/03\n\nOu escreva outro dia, como 22/03.",
  );
  assert.equal(full.kind === "days" && full.fullDate, "2027-03-02");
  const times = only(
    "Horários livres em quinta-feira, 04/03:\n\n1. 09:00\n2. 10:30\n\nOu escreva outro horário, como 15:30.",
  );
  assert.deepEqual(times.kind === "times" && times.choices.map(({ value }) => value), [
    instantOf("2027-03-04", 540),
    instantOf("2027-03-04", 630),
  ]);
  const nearest = only(
    "Não há horário livre em quinta-feira, 04/03, às 10:00. Os mais próximos são:\n\n1. quinta-feira, 04/03, às 09:30\n\nOu escreva outro dia e horário.",
  );
  assert.deepEqual(nearest.kind === "nearest" && [nearest.wanted, nearest.choices[0]?.value], [
    instantOf("2027-03-04", 600),
    instantOf("2027-03-04", 570),
  ]);
});

void test("os resumos que pedem SIM", () => {
  assert.deepEqual(
    only(
      "Corte + barba com Bruno Dias, quinta-feira, 04/03, às 10:00, R$ 70,00.\nPosso marcar? Responda SIM ou NÃO.",
    ),
    {
      kind: "summary",
      change: { kind: "book", visit: cut, cents: 7000 },
    },
  );
  assert.deepEqual(
    only(
      "Mudar Corte + barba com Bruno Dias, quinta-feira, 04/03, às 10:00\npara sexta-feira, 05/03, às 11:15, com Caio Mendes?\nResponda SIM ou NÃO.",
    ),
    {
      kind: "summary",
      change: {
        kind: "reschedule",
        from: cut,
        to: { at: instantOf("2027-03-05", 675), professional: "Caio Mendes" },
      },
    },
  );
  assert.deepEqual(
    only(
      "Cancelar Corte + barba com Bruno Dias, quinta-feira, 04/03, às 10:00? Responda SIM ou NÃO.",
    ),
    {
      kind: "summary",
      change: { kind: "cancel", visit: cut },
    },
  );
});

void test("o que já aconteceu, na conversa e nos avisos", () => {
  const visit = "Corte + barba com Bruno Dias, quinta-feira, 04/03, às 10:00";
  assert.deepEqual(
    only(`Marcado: ${visit}, R$ 70,00. Se precisar mudar, é só escrever por aqui.`),
    { kind: "booked", visit: cut, cents: 7000 },
  );
  assert.deepEqual(only(`Remarcado: ${visit}.`), { kind: "rescheduled", to: cut });
  assert.deepEqual(only(`Cancelado: ${visit}. Quando quiser marcar de novo, é só escrever.`), {
    kind: "cancelled",
    visit: cut,
  });
  assert.deepEqual(only(`Presença confirmada: ${visit}. Até lá!`), {
    kind: "attending",
    visit: cut,
  });
  assert.deepEqual(only(`O horário é seu: ${visit}, R$ 70,00.`), {
    kind: "won",
    visit: cut,
    cents: 7000,
  });
  assert.deepEqual(
    only(
      `Olá! Lembrete do seu horário em Barbearia Navalha: ${visit}. Para não receber lembretes, responda PARAR.`,
    ),
    { kind: "reminder", visit: cut },
  );
  const asked = `Olá! Você tem horário em Barbearia Navalha: ${visit}. Podemos contar com você? Responda SIM ou NÃO. Para não receber lembretes, responda PARAR.`;
  assert.deepEqual(only(asked), { kind: "attendance", visit: cut });
  assert.deepEqual(only(`Podemos contar com você? ${visit}.\nResponda SIM ou NÃO.`), {
    kind: "attendance",
    visit: cut,
  });
  const offer = `Olá! Abriu um horário em Barbearia Navalha: ${visit}, por R$ 70,00. Quer ficar com ele? Responda SIM ou NÃO até as 09:30. O horário é de quem confirmar primeiro.`;
  assert.deepEqual(only(offer), {
    kind: "offer",
    visit: cut,
    cents: 7000,
    until: instantOf("2027-03-01", 570),
  });
  for (const [change, text] of [
    ["booked", `está marcado: ${visit}. Para remarcar ou cancelar, responda por aqui.`],
    ["rescheduled", `mudou. Agora é ${visit}. Se não puder, responda por aqui.`],
    ["cancelled", `foi cancelado: ${visit}. Para marcar outro, responda por aqui.`],
  ] as const) {
    assert.deepEqual(only(`Olá! Seu horário em Barbearia Navalha ${text}`), {
      kind: "notice",
      change,
      visit: cut,
    });
  }
});

void test("recusas, desvios e o que ninguém esperava", () => {
  const menu = "\n\n1. Agendar\n2. Remarcar\n3. Cancelar\n4. Falar com atendente";
  const refusal = only(`Você não tem horário marcado por aqui.${menu}`);
  assert.equal(refusal.kind === "paths" && refusal.intro, "Você não tem horário marcado por aqui.");
  const denied = only(
    "Tudo bem, nada foi marcado. O que você prefere?\n\n1. Outro horário no mesmo dia\n2. Outro dia\n3. Falar com atendente",
  );
  assert.deepEqual(denied.kind === "paths" && denied.choices.map(({ value }) => value), [
    "same_day",
    "other_day",
    "human",
  ]);
  assert.deepEqual(
    kinds(
      "Vou chamar alguém da equipe para continuar por aqui.\n\nPara voltar ao atendimento automático, responda MENU.",
    ),
    ["handoff", "remark"],
  );
  assert.deepEqual(kinds(`Desculpe, não entendi.\n\nComo posso ajudar?${menu}`), [
    "misunderstood",
    "paths",
  ]);
  assert.deepEqual(kinds("Isto o robô nunca disse."), ["unknown"]);
  assert.equal(
    only(
      "Não encontrei horário nos próximos 14 dias. Escreva outro dia, como 22/03, ou responda ATENDENTE para falar com a equipe.",
    ).kind,
    "nothing",
  );
});

void test("na virada do ano, 02/01 é o de daqui a pouco", () => {
  const eve = instantOf("2027-12-30", 600);
  const [saying] = read("Para que dia?\n\n1. domingo, 02/01", eve);
  assert.equal(saying?.kind === "days" && saying.choices[0]?.value, "2028-01-02");
});
