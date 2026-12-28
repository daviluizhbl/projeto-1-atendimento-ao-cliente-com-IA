import { HELD_OUT, OWN, type Labeled } from "./messages.ts";
import { readers, type Reader } from "./readers.ts";

// Compara o Quando com o que já existe. Uso: `npm install` nesta pasta, uma vez, e
// `npm run bench` na de cima. Com `--erros`, mostra cada mensagem que o Quando errou.

type Field = "date" | "time";

interface Score {
  /** Havia um dia (ou hora) e ele foi lido certo. */
  right: number;
  /** Leu outro, ou leu onde não havia. É o erro caro: marca no dia errado. */
  wrong: number;
  /** Havia, e não leu. O bot pergunta de novo. */
  missed: number;
  /** Quantas mensagens têm um dia (ou hora). */
  total: number;
}

function score(read: Reader, messages: readonly Labeled[], field: Field): Score {
  const result = { right: 0, wrong: 0, missed: 0, total: 0 };
  for (const message of messages) {
    const accepted = message[field];
    const answer = read(message.text, message.now)[field];
    const isSaid = !accepted.includes(null);
    if (isSaid) result.total += 1;
    if (answer === null) result.missed += isSaid ? 1 : 0;
    else if (!accepted.includes(answer)) result.wrong += 1;
    else if (isSaid) result.right += 1;
  }
  return result;
}

const percent = (part: number, whole: number): string =>
  whole === 0 ? "-" : `${((100 * part) / whole).toFixed(1).replace(".", ",")}%`;

const row = (name: string, { right, wrong, missed, total }: Score): string =>
  `| ${name} | ${right} de ${total} (${percent(right, total)}) | ${wrong} | ${missed} |`;

const all = await readers();
for (const [title, messages] of [
  [`Mensagens da avaliação do AgendaIA (${HELD_OUT.length})`, HELD_OUT],
  [`Frases do corpus do Quando (${OWN.length})`, OWN],
] as const) {
  console.log(`\n### ${title}`);
  for (const [label, field] of [
    ["Dia", "date"],
    ["Hora", "time"],
  ] as const) {
    console.log(`\n| ${label} | Leu certo | Leu errado | Não leu |\n| --- | --- | --- | --- |`);
    for (const [name, read] of all) console.log(row(name, score(read, messages, field)));
  }
}

if (process.argv.includes("--erros")) {
  const [, read] = all[0] ?? [];
  for (const { text, now, ...accepted } of [...HELD_OUT, ...OWN]) {
    const answer = read?.(text, now);
    for (const field of ["date", "time"] as const) {
      const value = answer?.[field] ?? null;
      if (accepted[field].includes(value)) continue;
      console.log(`\n${field}: leu ${value}, esperado ${accepted[field].join(" ou ")}\n  ${text}`);
    }
  }
}
