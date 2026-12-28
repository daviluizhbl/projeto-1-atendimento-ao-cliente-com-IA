import { rule, type Canon, type Found } from "./canon.ts";
import { readCue, type Cue } from "./cues.ts";
import { readDay, type DayAtom, type Today } from "./days.ts";
import { readHours, type Asked, type HoursAtom } from "./hours.ts";
import { oneDay } from "./span.ts";

/** O que um dia ou uma hora está fazendo na mensagem. */
export type Role =
  /** O que a pessoa quer, ou sobre o que pergunta. */
  | "wanted"
  /** O que ela diz que não serve. */
  | "unwanted"
  /** O horário que ela já tem: "mudar de QUINTA para sexta". */
  | "current"
  /** O que já foi: "SEMANA PASSADA cortei aí". */
  | "past"
  /** O que só explica o pedido: "tenho um casamento no SÁBADO". */
  | "reason";

export type AtomValue = { type: "day"; atom: DayAtom } | { type: "hours"; atom: HoursAtom };

export interface Atom {
  value: AtomValue;
  /** O lugar dele na lista de tokens. */
  at: number;
  /** As palavras que o dizem, de `from` até antes de `to`. */
  from: number;
  to: number;
  role: Role;
  /** "Saio às 18h": o que não serve é o que vem antes. */
  isLeaving: boolean;
  /** "Quinta, quer dizer, sexta": este toma o lugar do anterior. */
  isFix: boolean;
}

export interface CueToken {
  cue: Cue;
  from: number;
  to: number;
}

export type Token = Atom | CueToken;

export const isAtom = (token: Token | undefined): token is Atom =>
  token !== undefined && "value" in token;
const isCue = (token: Token | undefined, ...cues: Cue[]): boolean =>
  token !== undefined && "cue" in token && cues.includes(token.cue);

/** Em "3 ou 4 de março", o 3 é dia por causa do que vem depois. */
const LISTED_DAYS = rule(
  "(?:(?:\\d{1,2}|1o) (?:,|ou|e) ){1,5}(?:\\d{1,2}|1o) (?:/ \\d{1,2}|(?:de |do )?(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|proximo mes|mes que vem))",
);

const SPLIT_TOMORROW = rule("(?:a )?manha(?= (?:as )?(?:1[2-9]|2[0-3]) (?:h|:))");

/** "A manhã às 15h" e "manhã às 15h" são "amanhã": quinze horas não é de manhã. */
function readSplitTomorrow(canon: Canon, index: number, today: Today): Found<DayAtom> | null {
  const isMorning = /^(?:de|da|na|pela)$/.test(canon.word(index - 1));
  const found = isMorning ? null : canon.read(SPLIT_TOMORROW, index);
  return (
    found && { value: { kind: "day", said: { span: oneDay(today.day + 1) } }, next: found.next }
  );
}

export function tokenize(canon: Canon, { today, asked }: { today: Today; asked: Asked }): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < canon.words.length) {
    const previous = lastOfList(tokens);
    const day =
      readSplitTomorrow(canon, index, today) ??
      readDay(canon, index, {
        today,
        isAsked: asked === "day",
        followsNumber: previous === "number" || canon.read(LISTED_DAYS, index) !== null,
      });
    const hours = readHours(canon, index, { asked, followsClock: previous === "clock" });
    const cue = readCue(canon, index);
    const longestNext = Math.max(day?.next ?? 0, hours?.next ?? 0);
    const base = {
      ...{ at: tokens.length, from: index, role: "wanted" as const },
      ...{ isLeaving: false, isFix: false },
    };
    if (cue && cue.next > longestNext) {
      tokens.push({ cue: cue.value, from: index, to: cue.next });
      index = cue.next;
    } else if (day && day.next >= longestNext) {
      tokens.push({ ...base, value: { type: "day", atom: day.value }, to: day.next });
      index = day.next;
    } else if (hours) {
      tokens.push({ ...base, value: { type: "hours", atom: hours.value }, to: hours.next });
      index = hours.next;
    } else {
      index += 1;
    }
  }
  return tokens;
}

/** Entre dois itens cabem ", ou não": mais que isso, já não é a mesma lista. */
const MOST_LINKS = 4;

/** O que veio antes, se só há "ou", "e" ou vírgula depois dele. */
function lastOfList(tokens: readonly Token[]): "number" | "clock" | null {
  const isLink = (at: number) => isCue(tokens[at], "or", "and", "comma", "not");
  let index = tokens.length - 1;
  while (tokens.length - index <= MOST_LINKS && isLink(index)) index -= 1;
  const token = tokens[index];
  if (index === tokens.length - 1 || !isAtom(token)) return null;
  const { type, atom } = token.value;
  if (type === "hours") return atom.kind === "clock" ? "clock" : null;
  return atom.kind === "day" && atom.said.dayOfMonth !== undefined ? "number" : null;
}

const ENDS: Cue[] = ["stop", "question"];

/**
 * Até onde se olha em volta de uma palavra. Nenhuma frase tem tantos dias e horas, e sem o limite
 * uma mensagem gigante de "não, não, não" prenderia o processo.
 */
const REACH = 40;

const ahead = (tokens: readonly Token[], from: number): Token[] => tokens.slice(from, from + REACH);

/** Do token `from` até a próxima vírgula ou o fim da frase. */
function segment(tokens: readonly Token[], from: number): Token[] {
  const near = ahead(tokens, from);
  const end = near.findIndex((token) => isCue(token, "comma", ...ENDS));
  return end === -1 ? near : near.slice(0, end);
}

/** "Não tem como ser sexta?": com a interrogação, é um pedido educado. */
function isPolite(tokens: readonly Token[], index: number): boolean {
  const end = index + 1 + segment(tokens, index + 1).length;
  return isCue(tokens[end], "question");
}

/** Os itens da lista que termina antes de `index`: em "quinta e sexta não dá", os dois. */
function listBefore(tokens: readonly Token[], index: number): Atom[] {
  const atoms: Atom[] = [];
  let hasAnd = false;
  for (let at = index - 1; at >= Math.max(0, index - REACH); at -= 1) {
    const token = tokens[at];
    if (isAtom(token)) {
      atoms.push(token);
    } else if (isCue(token, "or", "and")) {
      hasAnd = true;
    } else if (isCue(token, "comma")) {
      // "Sexta às 15h, quinta não dá" só recusa a quinta. "Segunda, terça e quarta não", as três.
      const [previous, first] = [tokens[at - 1], atoms.at(-1)];
      const isSameList =
        hasAnd &&
        isAtom(previous) &&
        first !== undefined &&
        previous.value.type === first.value.type;
      if (!isSameList && atoms.length > 0) break;
    } else if (!isCue(token, "yes")) {
      break;
    }
  }
  return atoms;
}

/** Depois da vírgula, o que se dizia continua valendo ou não. */
function continuesAfterComma(
  tokens: readonly Token[],
  index: number,
  { role, isBusy }: { role: Role; isBusy: boolean },
): boolean {
  const after = segment(tokens, index + 1);
  const atoms = after.filter(isAtom);
  const [next] = atoms;
  if (after.some((token) => isCue(token, "yes", "book"))) return false;
  if (!next) return true;
  // Desde o último "não posso", "meu horário"... é o mesmo assunto.
  const before = tokens.slice(Math.max(0, index - REACH), index);
  const start = before.findLastIndex(
    (token) => !isAtom(token) && !isCue(token, "comma", "or", "and"),
  );
  const previous = before.slice(start + 1).findLast(isAtom);
  if (!previous) return true;
  const isSameType = next.value.type === previous.value.type;
  const hasBoth = new Set(atoms.map(({ value }) => value.type)).size > 1;
  if (!isSameType) return !hasBoth && !isBusy;
  if (role !== "unwanted") return false;
  // "Não posso segunda, terça e quarta" recusa as três. "Não posso quinta, sexta" oferece a sexta.
  const near = ahead(tokens, index + 1);
  const end = near.findIndex((token) => isCue(token, "yes", "book", "to", ...ENDS));
  const list = end === -1 ? near : near.slice(0, end);
  return (
    list.some((token) => isCue(token, "and")) ||
    list.some((token) => isCue(token, "not") && token.to - token.from === 1) ||
    list.filter(isAtom).length > 1
  );
}

export interface Hints {
  prefers: "earliest" | "latest" | null;
  keeps: { day: boolean; hours: boolean };
  /** Pediu para mudar um horário que já tem. */
  isChanging: boolean;
}

/** Diz a cada dia e hora o seu papel, pelas palavras em volta. */
export function assignRoles(tokens: Token[], canon: Canon): Hints {
  const hints: Hints = { prefers: null, keeps: { day: false, hours: false }, isChanging: false };
  let [role, isLeaving, isBusy, isBooking, isFix]: [Role, boolean, boolean, boolean, boolean] = [
    ...(["wanted", false, false, false, false] as const),
  ];
  const become = (next: Role) => {
    role = next;
    isLeaving = false;
    isBusy = false;
  };

  tokens.forEach((token, index) => {
    if (isAtom(token)) {
      // "Mudar das 15 PARA AS 16".
      if (canon.word(token.from) === "para" && role === "current") become("wanted");
      if (token.value.atom.kind === "past") become("past");
      Object.assign(token, { role, isLeaving, isFix });
      isFix = false;
      return;
    }
    const before = () => listBefore(tokens, index);
    const refuse = () => {
      for (const atom of before()) {
        if (atom.role === "wanted") atom.role = "unwanted";
      }
      become("wanted");
    };
    switch (token.cue) {
      case "or":
      case "and":
        break;
      case "comma":
        if (role !== "wanted" && !continuesAfterComma(tokens, index, { role, isBusy })) {
          become("wanted");
        }
        break;
      case "stop":
      case "question":
        become("wanted");
        isBooking = false;
        break;
      case "not": {
        const after = segment(tokens, index + 1);
        const isRefusal = before().length > 0 && !(after.some(isAtom) && !hasYesLater(after));
        if (isPolite(tokens, index)) become("wanted");
        else if (isRefusal && canon.word(token.from) !== "nem") refuse();
        else become("unwanted");
        break;
      }
      case "no":
        if (before().length > 0 && !isCue(tokens[index - 1], "comma", "yes")) refuse();
        else if (isAtom(tokens[index + 1])) become("unwanted");
        break;
      case "yes":
        if (role !== "past") become("wanted");
        break;
      case "book":
        become("wanted");
        isBooking = true;
        break;
      case "change":
        become("current");
        hints.isChanging = true;
        break;
      case "mine":
        // Em "marcar meu horário" e "deixa marcado", o horário ainda vai existir.
        if (!isBooking && !/^(?:deix|fic(?:a|ar)$)/.test(canon.word(token.from - 1)))
          become("current");
        break;
      case "instead":
        become("current");
        break;
      case "to":
        if (role === "current") become("wanted");
        break;
      case "busy":
        become("unwanted");
        isBusy = true;
        break;
      case "leaving":
        become("unwanted");
        isLeaving = true;
        isBusy = true;
        break;
      case "reason":
        become("reason");
        break;
      case "was":
        if (role !== "current") become("past");
        break;
      case "fix":
        isFix = true;
        if (role !== "current") become("wanted");
        break;
      case "same_day":
        hints.keeps.day = true;
        break;
      case "same_hours":
        hints.keeps.hours = true;
        break;
      case "earliest":
      case "latest":
        if (role === "wanted") hints.prefers = token.cue;
        break;
      default:
        token.cue satisfies never;
    }
  });
  return hints;
}

/** "Quinta não posso sexta sim": o "sim" é da sexta, e o "não posso", da quinta. */
function hasYesLater(tokens: readonly Token[]): boolean {
  const atom = tokens.findIndex(isAtom);
  return tokens.slice(atom).some((token) => isCue(token, "yes"));
}
