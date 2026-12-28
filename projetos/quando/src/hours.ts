import { LAST_MINUTE, type Minute } from "./calendar.ts";
import { longest, rule, type Canon, type Found, type Groups } from "./canon.ts";
import { MONTHS } from "./words.ts";

/** De que minuto a que minuto alguém começa a ser atendido. Os dois contam. */
export interface Window {
  from: Minute;
  to: Minute;
}

/** Os minutos que a hora dita pode ser. "3" é [3:00, 15:00]; "15h" e "3 da tarde" são só um. */
export type Face = readonly Minute[];

export type HoursAtom =
  | { kind: "clock"; face: Face; isApproximate: boolean }
  | { kind: "between"; from: Face; to: Face }
  /** `isLoose`: "depois das 7" fala da noite; "a partir das 7", da manhã. */
  | { kind: "from"; face: Face; isLoose: boolean }
  | { kind: "until"; face: Face; isInclusive: boolean }
  | { kind: "period"; window: Window }
  /** "Às 25h": foi dita, e não existe. */
  | { kind: "missing" };

const at = (hour: number, minute = 0): Minute => hour * 60 + minute;

// ─── A hora ─────────────────────────────────────────────────────────────────

const HOUR = "(?<hour>\\d{1,2}|uma)";
/** "E meio" é engano comum. "9h e meio-dia" são duas horas. */
const HALF = "(?<meia>meia(?! noite(?: |$))|meio(?! dia(?: |$)))";
/** Minuto falado é de cinco em cinco: "às 15 e 16" são duas horas, e "às 15 e 15" é uma. */
const SPOKEN = `(?:${HALF}|(?<minute>[0-5][05]|5)(?: min)?(?! (?:h|horas|:)(?: |$)))`;
const SUFFIX = "(?: (?:da|de|a|na|pela) (?<period>manha|tarde|noite|madrugada)| (?<half>[ap] ?m))?";

/**
 * Em "14h - 13/10" e "14h, 13 de maio", o 13 é dia; em "depois de 15 dias", é prazo. Em "às
 * 9/10h", são duas horas.
 */
const NOT_A_DAY = `(?! / (?:0?\\d|1[0-2])(?! (?:h|horas|:)(?: |$))(?: |$))(?! (?:de |do )?(?:${MONTHS.join("|")})(?: |$))(?! (?:dias|semanas|meses|anos|min)(?: |$))`;

const TO_THE_HOUR = rule(
  `(?:falta(?:m|ndo)? )?(?<before>\\d{1,2}) (?:min )?para (?:as |a |o )?(?:${HOUR}(?: h| horas)?|(?<noon>meio dia)|(?<midnight>meia noite))${SUFFIX}`,
);
const NOON = rule(`meio dia(?: e ${SPOKEN})?`);
const MIDNIGHT = rule(`meia noite(?: e ${SPOKEN})?`);
const WITH_MINUTES = rule(
  `${HOUR} (?::|h|h :) (?<minute>\\d{2})(?: min)?${NOT_A_DAY}(?: h)?${SUFFIX}`,
);
const ON_THE_HOUR = rule(`${HOUR} (?:(?:h|horas)(?: em ponto)?|em ponto)${SUFFIX}(?: em ponto)?`);
const MARKED = rule(`${HOUR} (?:h|horas) e ${SPOKEN}${SUFFIX}`);
const AND_MINUTES = rule(`${HOUR} e ${SPOKEN}${SUFFIX}`);
const DOTTED = rule(`${HOUR} \\. (?<minute>\\d{2})${SUFFIX}`);
/** "Às 1530". */
const TOGETHER = rule("(?<hour>[01]\\d|2[0-3])(?<minute>[0-5]\\d)");
const BARE = rule(`${HOUR}${SUFFIX}${NOT_A_DAY}`);
const ALONE = rule(`${HOUR}${NOT_A_DAY}`);

const hourOf = ({ hour }: Groups): number => (hour === "uma" ? 1 : Number(hour));
const minuteOf = ({ meia, minute }: Groups): number => (meia ? 30 : Number(minute ?? 0));

/** "10 à tarde" não é uma hora: ou o 10 é dia, ou a pessoa se enganou. */
function isInPeriod(groups: Groups): boolean {
  const hour = hourOf(groups);
  if (groups["period"] === "tarde") return hour <= 7 || (hour >= 12 && hour < 20);
  return groups["period"] !== "manha" || hour <= 12;
}

/** "14h15h" é engano de digitação. "14h 15h" são duas horas. */
function isTwoHours(canon: Canon, index: number): boolean {
  const [hour, minute] = [canon.words[index + 1], canon.words[index + 2]];
  return hour?.text === "h" && canon.word(index + 3) === "h" && hour.end !== minute?.start;
}

/** Vazio se a hora não existe. */
function faceOf(groups: Groups): Face {
  const [hour, minute] = [hourOf(groups), minuteOf(groups)];
  if (hour > 23 || minute > 59) return [];
  const { period, half } = groups;
  // Quem escreve "08:00" conta as horas até 24.
  const isFullDay = hour === 0 || hour > 12 || groups["hour"]?.startsWith("0");
  if (isFullDay && !(hour < 12 && period)) return [at(hour, minute)];
  // "12 da noite" é meia-noite, e "1 da noite" já é madrugada.
  if (period === "noite" && (hour === 12 || hour < 5)) return [at(hour % 12, minute)];
  if (hour === 12) return [at(period === "madrugada" ? 0 : 12, minute)];
  if (period === "manha" || period === "madrugada" || half?.startsWith("a")) {
    return [at(hour, minute)];
  }
  if (period || half) return [at(hour + 12, minute)];
  return [at(hour, minute), at(hour + 12, minute)];
}

/** "Quinze para as três": 2:45 ou 14:45. */
function faceBefore(groups: Groups): Face | null {
  const before = Number(groups["before"]);
  if (before === 0 || before > 30 || before % 5 !== 0) return null;
  const target = groups["noon"] ? [at(12)] : groups["midnight"] ? [at(24)] : faceOf(groups);
  return target.map((minute) => (minute + at(24) - before) % at(24));
}

const DURATION_AFTER = rule(
  "(?:(?:depois|antes)(?! d)|de antecedencia|de duracao|de atraso|atrasad[oa]|atras|seguid[oa]s|por dia|por semana|mais tarde|mais cedo|de relogio|de folga|de espera|esperando)",
);
const DURATION_BEFORE = new Set([
  ...["dura", "duram", "durou", "demora", "demoram", "demorou", "leva", "levam", "levou", "faz"],
  ...["fazem", "ha", "por", "durante", "cada", "atraso", "atrasar", "atrasado", "atrasada"],
  ...["atrasei", "esperando", "esperei", "espera", "em", "mais", "menos", "uns", "so", "gasta"],
  ...["dormi", "trabalhei", "fiquei", "quase", "umas"],
]);
/** Depois destas, "2 horas" por extenso diz a hora: "amanhã 2 horas", "quinta, 3 horas". */
const HOUR_AFTER = new Set([
  ...["", "hoje", "amanha", "feira", "vem", "agora", "ou", "e", ",", "\n", "?", "!", ".", "-", ")"],
  ...["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado", "mes"],
]);

/** "Leva 2 horas" e "sessão de 2h" dizem quanto dura, não que horas são. */
function isDuration(canon: Canon, index: number, next: number, hour: number): boolean {
  const previous = canon.word(index - 1);
  if (hour >= 24 || canon.read(DURATION_AFTER, next)) return true;
  if (hour > 12) return previous === "ha";
  if (previous === "de" || previous === "ate") return hour <= 5;
  const isSpelled = canon.word(index + 1) === "horas";
  if (DURATION_BEFORE.has(previous) || !isSpelled) return DURATION_BEFORE.has(previous);
  if (canon.word(index) === "uma") return true;
  // "9 horas" quase sempre é a hora. "2 horas" pode ser quanto demora.
  return hour <= 6 && !HOUR_AFTER.has(previous) && !/^\d+$/.test(previous);
}

/**
 * As horas que se podem ler a partir de `index`, da que explica mais palavras para a que explica
 * menos. Um número sozinho só vale com `hasCue`: quando o que veio antes ("às", "depois das") ou
 * a pergunta já diz que é de hora que se fala.
 */
function readFaces(canon: Canon, index: number, hasCue: boolean): Found<Face>[] {
  const faces: Found<Face>[] = [];
  const read = (pattern: RegExp, accepts: (groups: Groups, next: number) => boolean) => {
    const found = canon.read(pattern, index);
    if (found && accepts(found.value, found.next)) {
      faces.push({ value: faceOf(found.value), next: found.next });
    }
  };
  const isSaid = ({ period, half }: Groups) => hasCue || Boolean(period ?? half);
  const isHour = (groups: Groups, next: number) =>
    isSaid(groups) || !isDuration(canon, index, next, hourOf(groups));

  // Em "das 15 para as 16", o "para" muda o horário de lugar. Em "será que dá 15 pras 3", não.
  const previous = canon.word(index - 1);
  const isMove = /^(?:das|de|do)$/.test(previous) || canon.slice(index - 1, index + 1) === "da 1";
  const before = isMove ? null : canon.read(TO_THE_HOUR, index);
  const beforeFace = before && faceBefore(before.value);
  if (beforeFace) faces.push({ value: beforeFace, next: before.next });
  for (const [pattern, hour] of [
    [NOON, 12],
    [MIDNIGHT, 0],
  ] as const) {
    const found = canon.read(pattern, index);
    if (found) faces.push({ value: [at(hour, minuteOf(found.value))], next: found.next });
  }
  read(WITH_MINUTES, (groups, next) => isHour(groups, next) && !isTwoHours(canon, index));
  read(MARKED, isHour);
  read(ON_THE_HOUR, isHour);
  read(AND_MINUTES, (groups) => isSaid(groups) || Boolean(groups["meia"]));
  read(DOTTED, () => hasCue);
  read(TOGETHER, () => /^(?:as|das|pelas|ate)$/.test(previous));
  read(BARE, (groups) => isSaid(groups) && isInPeriod(groups));
  read(ALONE, () => hasCue);
  return faces.sort((a, b) => b.next - a.next);
}

const readFace = (canon: Canon, index: number, hasCue: boolean): Found<Face> | null =>
  readFaces(canon, index, hasCue)[0] ?? null;

// ─── Faixas ─────────────────────────────────────────────────────────────────

const ARTICLE = "(?: (?:as|a|o|umas|la pelas|mais ou menos as))?";
const AFTER = rule(
  `(?:depois|passando|passad[ao]s?|passou|mais tarde que)(?: (?:das|de|da|do|as))?(?: umas| la pelas)?|apos${ARTICLE}`,
);
const STARTING = rule("(?:a partir|comecando)(?: (?:das|de|da|do|as))?(?: umas| la pelas)?");
const BEFORE = rule("(?:antes|mais cedo que)(?: (?:das|de|da|do|as))?");
const UNTIL = rule(`(?:ate|no maximo(?: ate)?|no mais tardar(?: ate)?|o mais tardar)${ARTICLE}`);
const BETWEEN = rule(`entre${ARTICLE}`);
const AND = rule("e(?: (?:as|a|o))?");
const RANGE_START = rule("(?:das|da|de|desde as|desde|do)");
const RANGE_TO = rule("(?:as|ate as|ate a|ate o|ate|a|ao|-)");
const ONWARD = rule("(?:em diante|para frente|para la|para cima|adiante|ou mais tarde|ou depois)");

const APPROXIMATE = rule(
  "(?:la (?:pel[ao]s?|por|para as|para umas)|por volta (?:d(?:as|a|e|o)|de umas)|perto d(?:as|a|e|o)|em torno d(?:as|a|e|o)|cerca d(?:as|e)|mais ou menos(?: as| a| umas| pelas)?|aproximadamente(?: as| a)?|pel[ao]s?|umas|tipo(?: as| umas| la pelas| assim)?|~)",
);
const MORE_OR_LESS = rule("mais ou menos|aproximadamente|por ai");
const EXACT = rule("(?:as|das|nas|para as|ao)");
/** "À uma". Com outro número, "a" é artigo: "a 2 quadras". */
const EXACT_ONE = rule("a(?= (?:1|uma)(?: h| horas| e| da| de| ,| !| \\?| \\.|$))");

/** O que faz de dois números duas horas: "h", ":", "às", "da tarde". */
const HAS_MARK = /(?:^| )(?:h|horas|:|as|meio dia|meia noite|manha|tarde|noite)(?: |$)/;

/** Duas horas com uma ligação no meio, como "14h e 16h" e "das 9 às 18". */
function readPair(canon: Canon, index: number, link: RegExp): Found<HoursAtom> | null {
  for (const from of readFaces(canon, index, true)) {
    const middle = canon.read(link, from.next);
    const to = middle && readFace(canon, middle.next, true);
    if (to && from.value.length > 0 && to.value.length > 0) {
      return { value: { kind: "between", from: from.value, to: to.value }, next: to.next };
    }
  }
  return null;
}

/** "Sexta 13 às 13h" não é uma faixa. */
const isSameHour = (atom: HoursAtom): boolean =>
  atom.kind === "between" && String(atom.from) === String(atom.to);

function readRange(canon: Canon, index: number, asked: Asked): Found<HoursAtom> | null {
  const between = canon.read(BETWEEN, index);
  if (between) return readPair(canon, between.next, AND);
  const start = canon.read(RANGE_START, index);
  const first = start?.next ?? index;
  const pair = readPair(canon, first, RANGE_TO);
  if (!pair || isSameHour(pair.value)) return null;
  // Perguntaram o dia, e responderam "15 às 10h": o 15 é o dia.
  if (asked === "day" && !start && canon.word(index + 1) === "as") return null;
  // "De 10 a 12" pode ser dia, preço ou quantidade. Com "das", "às" ou "h", é hora.
  const isTime =
    asked === "time" || canon.word(index) === "das" || HAS_MARK.test(canon.slice(first, pair.next));
  return isTime ? pair : null;
}

const LIMITS: [pattern: RegExp, read: (face: Face) => HoursAtom][] = [
  [AFTER, (face) => ({ kind: "from", face, isLoose: true })],
  [STARTING, (face) => ({ kind: "from", face, isLoose: false })],
  [UNTIL, (face) => ({ kind: "until", face, isInclusive: true })],
  [BEFORE, (face) => ({ kind: "until", face, isInclusive: false })],
];

/** "Até 2 horas antes" é antecedência. "Até as 2 horas" é um horário. */
const NOTICE = rule("(?:antes|depois)(?! d)|de antecedencia");

function readLimit(canon: Canon, index: number): Found<HoursAtom> | null {
  for (const [pattern, read] of LIMITS) {
    const cue = canon.read(pattern, index);
    const face = cue && readFace(canon, cue.next, true);
    if (!face || face.value.length === 0) continue;
    const hasArticle = /^(?:[ao]s?|das?)$/.test(canon.word(cue.next - 1));
    if (!hasArticle && canon.read(NOTICE, face.next)) return null;
    return { value: read(face.value), next: face.next };
  }
  return null;
}

/** "Das 14h em diante", "18h pra frente". */
function readOnward(canon: Canon, index: number): Found<HoursAtom> | null {
  const start = canon.read(RANGE_START, index);
  const face = readFace(canon, start?.next ?? index, start !== null);
  const onward = face && canon.read(ONWARD, face.next);
  if (!onward || face.value.length === 0) return null;
  return { value: { kind: "from", face: face.value, isLoose: false }, next: onward.next };
}

function readClock(canon: Canon, index: number, hasCue: boolean): Found<HoursAtom> | null {
  const approximate = canon.read(APPROXIMATE, index);
  // "Leva umas 4 horas".
  if (approximate && DURATION_BEFORE.has(canon.word(index - 1))) return null;
  const exact = canon.read(EXACT, index) ?? canon.read(EXACT_ONE, index);
  const cue = approximate ?? exact;
  const face = readFace(canon, cue?.next ?? index, hasCue || cue !== null);
  if (!face) return null;
  if (face.value.length === 0) {
    // Só "às 25h" afirma uma hora. "48h" é prazo, e "24h", quem não fecha.
    return exact && { value: { kind: "missing" }, next: face.next };
  }
  const trailing = canon.read(MORE_OR_LESS, face.next);
  const isApproximate = approximate !== null || trailing !== null;
  return {
    value: { kind: "clock", face: face.value, isApproximate },
    next: trailing?.next ?? face.next,
  };
}

// ─── "Daqui a 2 horas" ──────────────────────────────────────────────────────

export const DAY_MINUTES = 24 * 60;

const WAIT = rule(
  "(?:daqui|dentro)(?: a| ha| de)?(?: uns| umas?)?(?: (?<hours>\\d{1,2}) (?:h|horas)(?: e (?<meia>meia)|(?: e)? (?<minutes>\\d{2})(?: min)?)?| (?<only>\\d{1,3}) min| (?<half>meia) horas| uma horas(?: e (?<andHalf>meia))?)",
);

/** Quantos minutos faltam, em "daqui a 2h" e "daqui a meia hora". */
export function readWait(canon: Canon, index: number): Found<Minute> | null {
  const found = canon.read(WAIT, index);
  if (!found) return null;
  const { hours, meia, minutes, only, half, andHalf } = found.value;
  // "Daqui a uma hora": o "uma" foi lido como artigo.
  const whole = only || half ? 0 : Number(hours ?? 1);
  const rest = half || meia || andHalf ? 30 : Number(only ?? minutes ?? 0);
  return { value: at(whole, rest), next: found.next };
}

// ─── Partes do dia ──────────────────────────────────────────────────────────

const PERIODS: [pattern: RegExp, from: Minute, to: Minute][] = [
  [rule("manha (?:bem )?cedo|(?:bem |logo )?cedo(?: (?:da|de|pela) manha)?"), at(6), at(9, 59)],
  [rule("comeco (?:da|de) manha"), at(6), at(9, 59)],
  [rule("meio (?:da|de) manha"), at(9), at(11)],
  [rule("fim (?:da|de) manha"), at(10, 30), at(12)],
  [rule("manha(?: toda| inteira)?"), at(6), at(11, 59)],
  [rule("antes (?:do almoco|de almoco|d[eo] almocar)"), at(6), at(12)],
  [rule("(?:(?:horas|horario|intervalo) (?:do|de) )?almoco"), at(11, 30), at(14)],
  [rule("(?:depois do|depois de|apos o|apos) almoco"), at(13), at(17, 59)],
  [rule("comeco (?:da|de) tarde"), at(12), at(14, 30)],
  [rule("meio (?:da|de) tarde"), at(14), at(16, 30)],
  [rule("fim (?:da|de) tarde"), at(16, 30), at(18, 30)],
  [rule("tarde(?: toda| inteira)?"), at(12), at(17, 59)],
  [rule("fim (?:do|de) (?:dia|expediente)"), at(17), at(20)],
  [rule("comeco (?:da|de) noite"), at(18), at(20)],
  [rule("fim da noite"), at(21), LAST_MINUTE],
  [rule("noite(?: toda| inteira)?"), at(18), LAST_MINUTE],
  [rule("madrugada"), at(0), at(5, 59)],
  [rule("(?:depois|apos)(?: do| o)? (?:trabalho|expediente|servico|trampo)"), at(18), LAST_MINUTE],
  [rule("horario comercial"), at(8), at(18)],
  [
    rule(
      "(?:o )?dia (?:todo|inteiro)|(?:em )?qualquer (?:um )?(?:horas|horario)|(?:horas|horario) (?:tanto faz|qualquer)|tanto faz (?:a |o )?(?:horas|horario)",
    ),
    at(0),
    LAST_MINUTE,
  ],
];

/** "Boa tarde" cumprimenta, "mais tarde" adia, "cheguei tarde" reclama. */
const PERIOD_AFTER = new Set([
  ...["", "de", "da", "a", "na", "no", "pela", "para", "essa", "esta", "nessa", "nesta", "dessa"],
  ...["toda", "todas", "hoje", "amanha", "ontem", "feira", "ou", "e", ",", "\n", "/", "ser", "so"],
  ...["prefiro", "quero", "periodo", "turno", "tem", "agora", "qualquer", "cada", "vem", "ao"],
  ...["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado", "(", "as", "?", "."],
  ...["seria", "melhor", "horario", "durante", "!", "sabados", "sextas", "do", "uma", "nem"],
]);
const NEEDS_CUE = new Set(["manha", "tarde", "noite", "cedo", "madrugada", "almoco"]);

function readPeriod(canon: Canon, index: number): Found<HoursAtom> | null {
  const isBare = NEEDS_CUE.has(canon.word(index));
  if (isBare && !PERIOD_AFTER.has(canon.word(index - 1))) return null;
  if (canon.word(index + 1) === "demais") return null;
  return longest(
    PERIODS.map(([pattern, from, to]) => {
      const found = canon.read(pattern, index);
      return found && { value: { kind: "period", window: { from, to } }, next: found.next };
    }),
  );
}

// ─── Tudo junto ─────────────────────────────────────────────────────────────

/** Em "3 ou 4 da tarde", o 3 é hora por causa do que vem depois. */
const LISTED = rule(
  "(?:\\d{1,2} (?:,|ou|e|/) ){1,4}\\d{1,2}(?: (?:h|horas|: \\d{2})| (?:da|de|a) (?:manha|tarde|noite))",
);

/** O que acabou de ser perguntado. Se foi a hora, um número sozinho é uma. */
export type Asked = "day" | "time" | undefined;

export interface HoursContext {
  asked: Asked;
  /** O trecho lido logo antes é uma hora, e só há "ou", "e" ou vírgula no meio. */
  followsClock: boolean;
}

export function readHours(
  canon: Canon,
  index: number,
  { asked, followsClock }: HoursContext,
): Found<HoursAtom> | null {
  // Em "às 15 e 6 às 10", o 6 é dia: tem a sua própria hora.
  const hasOwnHour = canon.word(index + 1) === "as";
  const isListed = canon.read(LISTED, index) !== null;
  return longest([
    readRange(canon, index, asked),
    readLimit(canon, index),
    readOnward(canon, index),
    readClock(canon, index, asked === "time" || isListed || (followsClock && !hasOwnHour)),
    readPeriod(canon, index),
  ]);
}
