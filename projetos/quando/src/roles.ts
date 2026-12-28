import type { Minute } from "./calendar.ts";
import { longest, rule, type Canon, type Found } from "./canon.ts";
import { readCue, type Cue } from "./cues.ts";
import { readDay, readFromThat, type DayAtom, type Said, type Today } from "./days.ts";
import { readGreeting } from "./greetings.ts";
import { DAY_MINUTES, readHours, readWait, type Asked, type HoursAtom } from "./hours.ts";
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
  /** De que lado não serve: "saio às 18h", antes; "preciso sair às 16h", depois. */
  refuses: "before" | "after" | null;
  /** "Quinta, quer dizer, sexta": este toma o lugar do anterior. */
  isFix: boolean;
  /** "Menos segunda", "que não seja segunda": vale para todas as segundas. */
  isExcept: boolean;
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

export interface TokenContext {
  today: Today;
  now: Minute;
  asked: Asked;
}

const LATER_TODAY = rule(
  "(?:ainda )?hoje (?:ainda )?(?:(?:um pouco|bem|so) )?mais tarde|mais tarde (?:ainda )?hoje",
);

/** "Daqui a 2h" e "hoje mais tarde" dizem o dia e a hora de uma vez. */
function readSoon(canon: Canon, index: number, { today, now }: TokenContext) {
  const later = canon.read(LATER_TODAY, index);
  if (later) {
    const day: DayAtom = { kind: "day", said: { span: oneDay(today.day) } };
    const hours: HoursAtom = { kind: "from", face: [now], isLoose: false };
    return { day, hours, next: later.next };
  }
  const wait = readWait(canon, index);
  if (!wait) return null;
  const minute = now + wait.value;
  const [days, rest] = [Math.floor(minute / DAY_MINUTES), minute % DAY_MINUTES];
  const day: DayAtom = { kind: "day", said: { span: oneDay(today.day + days) } };
  const hours: HoursAtom = { kind: "clock", face: [rest], isApproximate: true };
  return { day, hours, next: wait.next };
}

export function tokenize(canon: Canon, context: TokenContext): Token[] {
  const { today, asked } = context;
  const tokens: Token[] = [];
  let index = 0;
  while (index < canon.words.length) {
    const greeting = readGreeting(canon, index, (from) =>
      readDay(canon, from, { today, isAsked: false, followsNumber: false }),
    );
    if (greeting !== null) {
      index = greeting;
      continue;
    }
    const previous = lastOfList(tokens);
    const that = lastDay(tokens);
    const day = longest([
      readSplitTomorrow(canon, index, today),
      readDay(canon, index, {
        today,
        isAsked: asked === "day",
        isTimeAsked: asked === "time",
        followsNumber: previous?.kind === "number" || canon.read(LISTED_DAYS, index) !== null,
      }),
      that && readFromThat(canon, index, that, today),
    ]);
    // Em "dia 10 ou 11 de manhã", e em "10 à tarde" para quem perguntou o dia, o número é dia.
    const isDayNumber =
      /^\d+$/.test(canon.word(index)) &&
      ((previous?.kind === "number" && previous.isJoined) ||
        (asked === "day" && /^(?:de|a|na|pela)$/.test(canon.word(index + 1))));
    const hours =
      day && isDayNumber
        ? null
        : readHours(canon, index, { asked, followsClock: previous?.kind === "clock" });
    const cue = readCue(canon, index);
    const longestNext = Math.max(day?.next ?? 0, hours?.next ?? 0);
    const soon = readSoon(canon, index, context);
    const base = {
      ...{ at: tokens.length, from: index, role: "wanted" as const },
      ...{ refuses: null, isFix: false, isExcept: false },
    };
    if (soon && soon.next >= longestNext) {
      const { next: to } = soon;
      tokens.push({ ...base, value: { type: "day", atom: soon.day }, to });
      tokens.push({ ...base, at: base.at + 1, value: { type: "hours", atom: soon.hours }, to });
      index = to;
    } else if (cue && cue.next > longestNext) {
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

/** O último dia que a mensagem disse: "casamento dia 20, corto um dia antes". */
function lastDay(tokens: readonly Token[]) {
  const from = Math.max(0, tokens.length - REACH);
  const recent = tokens.slice(from);
  const at = recent.findLastIndex(
    (token) => isAtom(token) && token.value.type === "day" && token.value.atom.kind === "day",
  );
  const token = recent[at];
  if (!isAtom(token) || token.value.type !== "day" || token.value.atom.kind !== "day") return null;
  const said: Said = token.value.atom.said;
  const around = recent.slice(Math.max(0, at - 4), at + 3);
  const isExplained =
    around.some((other) => isCue(other, "reason", "busy", "maybe_busy")) &&
    !around.some((other) => isCue(other, "mine", "change"));
  return { said, isExplained, hasHours: recent.slice(at + 1).some(isAtom) };
}

interface Listed {
  kind: "number" | "clock";
  /** Por "ou" ou "e". Uma vírgula também separa o dia da hora: "dia 10, 11 da manhã". */
  isJoined: boolean;
}

/** O que veio antes, se só há "ou", "e" ou vírgula depois dele, ou se é ele que se muda. */
function lastOfList(tokens: readonly Token[]): Listed | null {
  // "Marquei às 14, mas preciso mudar para 16".
  const isMove =
    isCue(tokens.at(-1), "to") && tokens.slice(-REACH).some((token) => isCue(token, "change"));
  const isLink = (at: number) =>
    isMove ? at >= 0 && !isAtom(tokens[at]) : isCue(tokens[at], "or", "and", "comma", "not");
  const most = isMove ? REACH : MOST_LINKS;
  let index = tokens.length - 1;
  while (tokens.length - index <= most && isLink(index)) index -= 1;
  const token = tokens[index];
  if (index === tokens.length - 1 || !isAtom(token)) return null;
  const isJoined = isCue(tokens.at(-1), "or", "and", "to");
  const { type, atom } = token.value;
  if (type === "hours") return atom.kind === "clock" ? { kind: "clock", isJoined } : null;
  const isNumber = atom.kind === "day" && atom.said.dayOfMonth !== undefined;
  return isNumber ? { kind: "number", isJoined } : null;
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

/** Se a frase em que a palavra está termina em interrogação, sem vírgula antes. */
const isAsked = (tokens: readonly Token[], index: number): boolean =>
  isCue(tokens[index + 1 + segment(tokens, index + 1).length], "question");

/** O que tira um dia de uma lista, e não só recusa o mais perto. */
const EXCEPT = /^(?:menos|exceto|tirando|fora|sem ser|a nao ser|evitar|nao seja)/;

/** "Não tem como ser sexta?" é um pedido educado. "Não posso quinta tem sexta?", uma recusa. */
const POLITE =
  /^nao (?:me )?(?:da|daria|rol|vai |serve|seria|pod|tem |teria |atende|abr|func|trab)/;
function isPolite(tokens: readonly Token[], index: number, canon: Canon): boolean {
  const token = tokens[index];
  if (!token || !POLITE.test(canon.slice(token.from, token.to))) return false;
  if (canon.word(token.to - 1) === "podia") return false;
  return isAsked(tokens, index) && !segment(tokens, index + 1).some((next) => isCue(next, "yes"));
}

/** Os dias e as horas que vêm antes da próxima oferta: em "quinta tem sexta?", só a quinta. */
function untilYes(tokens: readonly Token[]): Atom[] {
  const yes = tokens.findIndex((token) => isCue(token, "yes", "book"));
  return (yes === -1 ? tokens : tokens.slice(0, yes)).filter(isAtom);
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
  let role: Role = "wanted";
  let refuses: Atom["refuses"] = null;
  let [isBusy, isBooking, isFix, isExcept] = [false, false, false, false];
  const become = (next: Role) => {
    role = next;
    refuses = null;
    isBusy = false;
    isExcept = false;
  };

  /** O horário de que se sai, em "DAS 13 pras 15" e "DE QUINTA pra sexta". */
  const moveFrom = (token: Token | undefined) => {
    if (!isAtom(token) || token.role !== "wanted") return;
    const isFrom = [token.from, token.from - 1].some((at) => /^d[aeo]s?$/.test(canon.word(at)));
    if (!isFrom) return;
    token.role = "current";
    hints.isChanging = true;
  };

  tokens.forEach((token, index) => {
    if (isAtom(token)) {
      // "Mudar das 15 PARA AS 16", "trocar as 15h PELAS 16h".
      const [word, previous] = [canon.word(token.from), tokens[index - 1]];
      const isNew = word === "para" || (/^pel[ao]s?$/.test(word) && isAtom(previous));
      if (isNew && role === "current") become("wanted");
      // "Das 13 pras 15", sem dizer "mudar".
      if (word === "para" && role === "wanted") moveFrom(previous);
      if (token.value.atom.kind === "past") become("past");
      Object.assign(token, { role, refuses, isFix, isExcept });
      isFix = false;
      return;
    }
    const before = () => listBefore(tokens, index);
    const turnBefore = (to: Role) => {
      for (const atom of before()) {
        if (atom.role === "wanted") atom.role = to;
      }
      become("wanted");
    };
    /** "Amanhã eu trabalho", "sábado tenho um casamento": fala do dia que veio logo antes. */
    const isAboutBefore = () =>
      isAtom(tokens[index - 1]) && untilYes(segment(tokens, index + 1)).length === 0;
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
        const [previous, next] = [before()[0], untilYes(after)[0]];
        // "Quinta não posso sexta sim" recusa a quinta. "Amanhã não posso de manhã só à tarde", a
        // manhã.
        const isOther = next?.value.type === previous?.value.type && hasYesLater(after);
        const isRefusal = previous !== undefined && (next === undefined || isOther);
        const said = canon.slice(token.from, token.to);
        if (isPolite(tokens, index, canon)) become("wanted");
        else if (isRefusal && said !== "nem") turnBefore("unwanted");
        else become("unwanted");
        isExcept = EXCEPT.test(said);
        break;
      }
      case "no": {
        const isNext = isAtom(tokens[index + 1]);
        const isAfterLink = isCue(tokens[index - 1], "comma", "yes", "and");
        if (before().length > 0 && !(isAfterLink && isNext)) {
          if (!isCue(tokens[index - 1], "comma", "yes")) turnBefore("unwanted");
        } else if (isNext) become("unwanted");
        break;
      }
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
        else if (role === "wanted" && isAtom(tokens[index + 1])) moveFrom(tokens[index - 1]);
        break;
      case "maybe_busy":
        // "Tem aula amanhã?" quer a aula.
        if (isAsked(tokens, index)) {
          become("wanted");
          break;
        }
        become("unwanted");
        isBusy = true;
        break;
      case "busy":
        if (isAboutBefore()) {
          turnBefore("unwanted");
          break;
        }
        become("unwanted");
        isBusy = true;
        break;
      case "leaving":
        become("unwanted");
        refuses = "before";
        isBusy = true;
        break;
      case "deadline":
        become("unwanted");
        refuses = "after";
        isBusy = true;
        break;
      case "reason":
        // "Sábado tenho um casamento" explica. Em "sábado, é pra um casamento", o sábado é o pedido.
        if (/^(?:tenho|terei|vou|vai|tem)$/.test(canon.word(token.from)) && isAboutBefore())
          turnBefore("reason");
        else become("reason");
        break;
      case "was":
        if (role !== "current") become("past");
        break;
      case "fix":
        isFix = true;
        if (role !== "current") become("wanted");
        break;
      case "aside":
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
