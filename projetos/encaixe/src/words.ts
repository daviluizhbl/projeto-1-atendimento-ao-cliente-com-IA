import type { Clue, Order, Person, Place, Puzzle } from "./puzzle.ts";

// O que se lê no jogo. Cada recado precisa dizer uma coisa só: quem joga decide por ele.

/** "9h" ou "9h30", a contar da abertura. Vale para qualquer hora do dia em que o jogo se passa. */
export function clock({ opens }: Pick<Puzzle, "opens">, slot: number): string {
  const minutes = opens + slot * 30;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}h${rest ? String(rest).padStart(2, "0") : ""}`;
}

/** "30 min", "1h" ou "1h30". */
export const lasting = (size: number): string =>
  size === 1 ? "30 min" : `${Math.floor(size / 2)}h${size % 2 ? "30" : ""}`;

export const the = ({ article, name }: Person): string => `${article} ${name}`;
const of = ({ article, name }: Person): string => `d${article} ${name}`;
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const pronoun = ({ article }: Person): string => (article === "a" ? "ela" : "ele");

export const placeName = (puzzle: Puzzle, { column, slot }: Place): string =>
  `às ${clock(puzzle, slot)} com ${the(staffAt(puzzle, column))}`;

/** O que está escrito em uma meia hora que já estava ocupada. */
export function busyName({ opens }: Pick<Puzzle, "opens">, slot: number): string {
  const minutes = opens + slot * 30;
  return minutes >= 11.5 * 60 && minutes < 14 * 60 ? "almoço" : "ocupado";
}

const NOBODY: Person = { name: "", article: "o" };
const staffAt = ({ staff }: Puzzle, column: number): Person => staff[column] ?? NOBODY;
const orderAt = ({ orders }: Puzzle, order: number): Person => orders[order] ?? NOBODY;

// ─── Os recados ─────────────────────────────────────────────────────────────

interface Facts {
  /** De quem o recado fala: quem atende ou o outro cliente. */
  who: Person;
  /** O horário de que ele fala. */
  time: string;
  me: Person;
}

type Lines = Record<Clue["kind"], ((facts: Facts) => string)[]>;

/** Quando quem fala é o próprio cliente. */
const SPOKEN: Lines = {
  with: [
    ({ who }) => `Só vou com ${the(who)}.`,
    ({ who }) => `Sou cliente ${of(who)} há anos, não troco.`,
    ({ who }) => `Tem que ser com ${the(who)}.`,
    ({ who }) => `Só confio n${the(who)}.`,
  ],
  not: [
    ({ who }) => `Pode ser qualquer pessoa, menos ${the(who)}.`,
    ({ who }) => `Com ${the(who)} não, por favor.`,
    ({ who }) => `Quero mudar: qualquer pessoa, menos ${the(who)}.`,
    ({ who }) => `Briguei com ${the(who)}. Com outra pessoa, por favor.`,
  ],
  from: [
    ({ time }) => `Só posso a partir das ${time}.`,
    ({ time }) => `Não chego antes das ${time}.`,
    ({ time }) => `Tenho reunião até as ${time}, antes não dá.`,
    ({ time }) => `Antes das ${time} eu não consigo.`,
  ],
  until: [
    ({ time }) => `Preciso sair até as ${time}.`,
    ({ time }) => `Meu ônibus passa às ${time}: tenho que ter saído.`,
    ({ time }) => `Às ${time} já tenho que estar na rua.`,
    ({ time }) => `Busco meu filho às ${time}. Até lá, tem que ter terminado.`,
  ],
  at: [
    ({ time }) => `Quero começar às ${time} em ponto.`,
    ({ time }) => `Só dá se for às ${time} em ponto.`,
  ],
  after: [
    ({ who }) => `Só depois que ${the(who)} sair.`,
    ({ who }) => `Fico com as crianças até ${the(who)} sair daí.`,
    ({ who }) => `Só consigo quando ${the(who)} já tiver terminado.`,
  ],
  before: [
    ({ who }) => `Preciso sair antes que ${the(who)} comece.`,
    ({ who }) => `Quero já ter saído quando ${the(who)} começar.`,
    ({ who }) => `Não quero encontrar ${the(who)}: saio antes que ${pronoun(who)} comece.`,
  ],
  together: [
    ({ who }) => `Quero começar na mesma hora que ${the(who)}.`,
    ({ who }) => `Vou com ${the(who)}: começamos na mesma hora.`,
    ({ who }) => `${capital(the(who))} e eu começamos na mesma hora.`,
  ],
  next: [
    ({ who }) => `Logo depois ${of(who)}, com a mesma pessoa.`,
    ({ who }) => `Assim que ${the(who)} sair, eu entro com a mesma pessoa.`,
  ],
  same: [
    ({ who }) => `Com a mesma pessoa que atender ${the(who)}.`,
    ({ who }) => `Quero quem for atender ${the(who)}.`,
    ({ who }) => `Quem cuidar ${of(who)} cuida de mim também.`,
  ],
};

/** Quando o cliente é um bicho, e quem fala é o dono dele. */
const OWNED: Lines = {
  with: [
    ({ who, me }) => `${capital(the(me))} só fica quiet${me.article} com ${the(who)}.`,
    ({ who }) => `Tem que ser com ${the(who)}.`,
    ({ who, me }) => `${capital(the(me))} só gosta ${of(who)}.`,
  ],
  not: [
    ({ who, me }) => `${capital(the(me))} tem medo ${of(who)}. Com outra pessoa, por favor.`,
    ({ who }) => `Pode ser qualquer pessoa, menos ${the(who)}.`,
    ({ who, me }) => `${capital(the(me))} rosna para ${the(who)}. Com outra pessoa, por favor.`,
  ],
  from: [
    ({ time }) => `Só consigo levar a partir das ${time}.`,
    ({ time, me }) => `Não chego com ${the(me)} antes das ${time}.`,
    ({ time }) => `Antes das ${time} eu não consigo levar.`,
  ],
  until: [
    ({ time }) => `Tem que terminar até as ${time}.`,
    ({ time }) => `Vou buscar às ${time}: já tem que ter terminado.`,
    ({ time }) => `Às ${time} saímos de viagem. Até lá, tem que ter terminado.`,
  ],
  at: [
    ({ time }) => `Levo às ${time} em ponto, e já começa.`,
    ({ time }) => `Só dá se começar às ${time} em ponto.`,
  ],
  after: [
    ({ who, me }) =>
      `${capital(the(me))} e ${the(who)} brigam. Só depois que ${the(who)} for embora.`,
    ({ who }) => `Só depois que ${the(who)} terminar.`,
    ({ who }) => `Só levo quando ${the(who)} já tiver terminado.`,
  ],
  before: [
    ({ who, me }) =>
      `${capital(the(me))} e ${the(who)} brigam. Tem que ir embora antes que ${the(who)} comece.`,
    ({ who }) => `Tem que terminar antes que ${the(who)} comece.`,
    ({ who }) => `Quero buscar antes que ${the(who)} comece.`,
  ],
  together: [
    ({ who, me }) => `${capital(the(me))} e ${the(who)} são da mesma casa: começam na mesma hora.`,
    ({ who }) => `Quero que comece na mesma hora que ${the(who)}.`,
    ({ who, me }) => `${capital(the(me))} chora sem ${the(who)}: têm que começar na mesma hora.`,
  ],
  next: [
    ({ who }) => `Logo depois ${of(who)}, com a mesma pessoa.`,
    ({ who }) => `Assim que ${the(who)} terminar, com a mesma pessoa.`,
  ],
  same: [
    ({ who }) => `Com a mesma pessoa que cuidar ${of(who)}.`,
    ({ who }) => `Quero quem for cuidar ${of(who)}.`,
    ({ who }) => `Quem cuidar ${of(who)} cuida dos dois.`,
  ],
};

const EASY = [
  "Qualquer horário serve.",
  "Estou de folga: a hora que der.",
  "Vocês escolhem.",
  "Moro do lado, é só chamar.",
  "Tanto faz com quem e quando.",
];

const whoIn = (puzzle: Puzzle, clue: Clue): Person =>
  "other" in clue
    ? orderAt(puzzle, clue.other)
    : "column" in clue
      ? staffAt(puzzle, clue.column)
      : NOBODY;

/** A frase de cada vez que a mesma exigência aparece: em um jogo, nenhuma se repete à toa. */
function lineFor<T>(puzzle: Puzzle, lines: readonly T[], before: number): T | undefined {
  // Por onde começar muda de jogo para jogo, sem sorteio: o recado é sempre o mesmo ao reabrir.
  const first = puzzle.busy.flat().reduce((sum, slot) => sum + slot, puzzle.opens / 60);
  return lines[(first + before) % lines.length];
}

/** Quantas vezes esta exigência já apareceu, lendo os pedidos na ordem. */
function timesBefore({ orders }: Puzzle, order: number, index: number): number {
  const kind = orders[order]?.clues[index]?.kind;
  const all = orders.flatMap(({ clues }, from) => clues.map((clue, at) => ({ clue, from, at })));
  return all.filter(
    ({ clue, from, at }) => clue.kind === kind && (from < order || (from === order && at < index)),
  ).length;
}

/** O recado de um pedido, com o que ele exige e nada mais. */
export function message(puzzle: Puzzle, order: number, hasOwner: boolean): string {
  const me = puzzle.orders[order];
  if (!me) return "";
  if (!me.clues.length) {
    const quiet = puzzle.orders.slice(0, order).filter(({ clues }) => !clues.length).length;
    return lineFor(puzzle, EASY, quiet) ?? "";
  }
  return me.clues
    .map((clue, index) => {
      const lines = (hasOwner ? OWNED : SPOKEN)[clue.kind];
      const line = lineFor(puzzle, lines, timesBefore(puzzle, order, index));
      const time = "slot" in clue ? clock(puzzle, clue.slot) : "";
      return line?.({ who: whoIn(puzzle, clue), time, me }) ?? "";
    })
    .join(" ");
}

/** Quantas frases diferentes há para cada exigência. Mais que isso em um jogo, e uma se repete. */
export const linesFor = (kind: Clue["kind"] | "none", hasOwner: boolean): number =>
  kind === "none" ? EASY.length : (hasOwner ? OWNED : SPOKEN)[kind].length;

/** A mesma exigência em terceira pessoa, para dizer o que não foi atendido. */
export function demand(puzzle: Puzzle, clue: Clue): string {
  const who = whoIn(puzzle, clue);
  const time = "slot" in clue ? clock(puzzle, clue.slot) : "";
  switch (clue.kind) {
    case "with":
      return `só quer ${the(who)}`;
    case "not":
      return `não quer ${the(who)}`;
    case "from":
      return `só pode a partir das ${time}`;
    case "until":
      return `precisa terminar até as ${time}`;
    case "at":
      return `precisa começar às ${time}`;
    case "after":
      return `só pode depois que ${the(who)} terminar`;
    case "before":
      return `precisa terminar antes que ${the(who)} comece`;
    case "together":
      return `precisa começar na mesma hora que ${the(who)}`;
    case "next":
      return `precisa vir logo depois ${of(who)}, com a mesma pessoa`;
    case "same":
      return `precisa da mesma pessoa que ${the(who)}`;
  }
}

/** "A Ana só pode a partir das 10h." */
export const complaint = (puzzle: Puzzle, order: number, clue: Clue): string =>
  `${capital(the(orderAt(puzzle, order)))} ${demand(puzzle, clue)}.`;

/** Nome, serviço e duração, para quem ouve a página. */
export const orderName = ({ name, service, size }: Order): string =>
  `${name}, ${service}, ${lasting(size)}`;

export { of, orderAt, pronoun, staffAt };
