// Do texto de WhatsApp para palavras que as regras entendem: sem acento, minúsculas, com
// abreviação desfeita, erro de digitação corrigido e número por extenso em algarismos. Cada
// palavra lembra o trecho do texto original de onde veio.

export interface Word {
  /** Como as regras leem. */
  text: string;
  /** Onde começa e termina no texto original. */
  start: number;
  end: number;
}

interface Piece extends Word {
  /** Encostada na anterior: "15h" são duas partes coladas. */
  isGlued: boolean;
  /** Com as letras repetidas que `text` já juntou: "feveeeiro". */
  typed: string;
  /** Do jeito que foi escrita. "Março" é o mês, e "marco" pode ser "eu marco". */
  raw: string;
}

export const plain = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Número que não pode ser dia nem hora: preço, telefone, idade, endereço. */
export const NOT_A_TIME = "#";

const PIECE = /\d+|(?:(?![ªº])[\p{L}\p{M}])+|\n|\S/gu;

function cut(text: string): Piece[] {
  const pieces: Piece[] = [];
  for (const { 0: raw, index } of text.matchAll(PIECE)) {
    const typed = plain(raw);
    pieces.push({
      // "Hojeee" e "siiim": três letras iguais seguidas são só empolgação.
      text: typed.replace(/(\p{L})\1{2,}/gu, "$1"),
      typed,
      start: index,
      end: index + raw.length,
      isGlued: pieces.at(-1)?.end === index,
      raw: raw.normalize("NFC").toLowerCase(),
    });
  }
  return pieces;
}

const isNumber = (text: string | undefined): boolean => text !== undefined && /^\d+$/.test(text);

const WEEKDAYS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];

/** `Map`, e não objeto: "constructor" em uma mensagem acharia o que não está na tabela. */
const NUMBERS = new Map(
  Object.entries({
    ...{ dois: 2, duas: 2, tres: 3, treis: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8 },
    ...{ nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15 },
    ...{ quize: 15, dezesseis: 16, dezeseis: 16, dezessete: 17, dezesete: 17, dezoito: 18 },
    ...{ dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50 },
  }),
);

/** Um espaço no valor vira mais de uma palavra. */
const ALIASES = new Map(
  Object.entries({
    ...{ hj: "hoje", oje: "hoje", hje: "hoje", hoj: "hoje", ojee: "hoje", hojee: "hoje" },
    ...{ amnh: "amanha", amnha: "amanha", amanh: "amanha", amn: "amanha", amanhan: "amanha" },
    ...{ dps: "depois", dpois: "depois", antis: "antes" },
    ...{ tersa: "terca", terxa: "terca", sesta: "sexta", sexra: "sexta", sezta: "sexta" },
    ...{ sgd: "segunda", sgda: "segunda", qrt: "quarta", qrta: "quarta", qnta: "quinta" },
    ...{ sxt: "sexta", sxta: "sexta", sbd: "sabado", sabd: "sabado", domg: "domingo" },
    ...{ sabadao: "sabado", domingao: "domingo", feiras: "feira", fera: "feira", fira: "feira" },
    ...{ pra: "para", pro: "para o", pros: "para os", pras: "para as", p: "para", pa: "para" },
    ...{ q: "que", prox: "proxima", proximas: "proxima", proximos: "proximo", mesma: "mesmo" },
    ...{ msm: "mesmo", msma: "mesmo", ateh: "ate", apartir: "a partir", daki: "daqui" },
    ...{ daqi: "daqui", daui: "daqui", dqui: "daqui" },
    ...{ n: "nao", naum: "nao", ñ: "nao", nn: "nao", tbm: "tambem", tb: "tambem" },
    ...{ hs: "h", hr: "h", hrs: "h", hora: "horas", oras: "horas", ora: "horas" },
    ...{ mins: "min", minuto: "min", minutos: "min", minutinhos: "min", minutinho: "min" },
    ...{ meiodia: "meio dia", meidia: "meio dia", meianoite: "meia noite" },
    ...{ cedinho: "cedo", cedim: "cedo", manhazinha: "manha", manhanzinha: "manha" },
    ...{ matina: "manha", noiti: "noite", tardi: "tarde", tardinha: "fim da tarde" },
    ...{ tardezinha: "fim da tarde", noitinha: "comeco da noite", madruga: "madrugada" },
    ...{ final: "fim", finalzinho: "fim", fimzinho: "fim", finzinho: "fim", inicio: "comeco" },
    ...{ iniciozinho: "comeco", comecinho: "comeco", meados: "meio", meado: "meio" },
    ...{ fds: "fim de semana", finde: "fim de semana", smn: "semana" },
    ...{ primeiro: "1o", feriadao: "feriado", feriados: "feriado" },
  }),
);

const SHORT_WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sab"];

export const MONTHS = [
  ...["janeiro", "fevereiro", "marco", "abril", "maio", "junho"],
  ...["julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
];

/**
 * O que se corrige com uma letra de diferença. Palavra curta fica de fora: "terça" está a uma
 * letra de "cerca", e "sexta", de "sexto".
 */
const CORRECTABLE = [
  ...["domingo", "segunda", "quarta", "quinta", "sabado"],
  ...["janeiro", "fevereiro", "agosto", "setembro", "outubro", "novembro", "dezembro"],
  ...["amanha", "depois", "semana", "proxima", "proximo", "madrugada", "daqui"],
];

/**
 * Palavras de verdade a uma letra das de cima, que alguém pode mandar. Procurei todas no dicionário
 * VERO, de 312 mil palavras, e deixei de fora as que quase ninguém usa, como "amanhar": nelas, é
 * mais provável o erro de digitação. No fim, os nomes de gente.
 */
const REAL_WORDS = new Set([
  ...["domino", "dominio", "domingos", "domingou", "seguida", "segundo", "segundos", "segundas"],
  ...["quanta", "quarto", "quartos", "quartas", "quartao", "quenta", "quieta", "quina", "quinoa"],
  ...["quinto", "quintos", "quintas", "quintal", "quita", "babado", "sabao", "sabados", "sabido"],
  ...["sacado", "safado", "sambado", "sanado", "sapado", "sarado", "sebado", "maneiro", "gosto"],
  ...["aposto", "acosto", "agasto", "acanha", "amansa", "apanha", "aranha", "manha", "tamanha"],
  ...["semanal", "semanas", "emana", "aproxima", "aproximo", "proximal", "proximas", "proximos"],
  ...["madrugado", "madrugava", "madrugara", "caqui", "raqui", "taqui"],
  ...["amanda", "amandha", "dominga"],
]);

/** Uma letra a mais, a menos, trocada ou fora de ordem. */
export function isOneEditAway(typed: string, target: string): boolean {
  if (typed === target || Math.abs(typed.length - target.length) > 1) return false;
  let start = 0;
  while (start < typed.length && typed[start] === target[start]) start += 1;
  let end = 0;
  const shortest = Math.min(typed.length, target.length) - start;
  while (end < shortest && typed.at(-1 - end) === target.at(-1 - end)) end += 1;
  const [left, right] = [
    typed.slice(start, typed.length - end),
    target.slice(start, target.length - end),
  ];
  if (left.length <= 1 && right.length <= 1) return true;
  return left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0];
}

const LONG_NUMBERS = [...NUMBERS.keys()].filter((name) => name.length >= 5);

/** "Dia quinte" é quinze, e não quinta: depois de "dia" vem um número. */
function numberAfterDay(pieces: readonly Piece[], index: number): string | undefined {
  const typed = pieces[index]?.text ?? "";
  if (pieces[index - 1]?.text !== "dia" || typed.length < 5 || WEEKDAYS.includes(typed)) return;
  return NUMBERS.get(closest(typed, LONG_NUMBERS) ?? "")?.toString();
}

function corrected(typed: string): string | null {
  if (typed.length < 5 || REAL_WORDS.has(typed) || CORRECTABLE.includes(typed)) return null;
  return closest(typed, CORRECTABLE);
}

/** O único a uma letra de distância. "Quanta" está a uma de quarta e a uma de quinta: nenhum. */
function closest(typed: string, targets: readonly string[]): string | null {
  const close = targets.filter((target) => isOneEditAway(typed, target));
  return close.length === 1 ? (close[0] ?? null) : null;
}

/** O que costuma vir junto de um dia abreviado. "Ter" e "dom" sozinhos são outras palavras. */
const BEFORE_SHORT = new Set([
  ...["na", "no", "pra", "para", "p", "proxima", "prox", "essa", "esse", "nessa", "nesse"],
  ...["toda", "todo", "a", "ate", "/", "-", "de", "e", "ou", ","],
]);
const AFTER_SHORT = new Set([
  ...["/", "-", ",", "que", "q", "feira", "as", "a", "de", "e", "ou", ".", "?", "!", ")", "\n"],
]);

/** "Ter?": o dia, a pontuação e um sorriso. */
const MOST_ALONE = 6;
const isOtherWord =
  (index: number) =>
  ({ text }: Piece, at: number): boolean =>
    at !== index && /\p{L}/u.test(text);

function weekdayFromShort(pieces: readonly Piece[], index: number): string | null {
  const weekday = SHORT_WEEKDAYS.indexOf(pieces[index]?.text ?? "");
  if (weekday === -1) return null;
  const [previous, next] = [pieces[index - 1]?.text, pieces[index + 1]?.text];
  // "30 seg" são segundos.
  if (isNumber(previous) && weekday === 1) return null;
  const isNearDay = (offset: number) =>
    SHORT_WEEKDAYS.includes(pieces[index + offset]?.text ?? "") &&
    [",", "/", "-", "a", "e", "ou", "ate"].includes(pieces[index + offset / 2]?.text ?? "");
  const isShort = (offset: number) => SHORT_WEEKDAYS.includes(pieces[index + offset]?.text ?? "");
  // "Seg, qua e sex", e também "seg qua sex".
  const isInList = isNearDay(2) || isNearDay(-2) || isShort(1) || isShort(-1);
  const isRisky = weekday === 0 || weekday === 2;
  const isAlone = pieces.length <= MOST_ALONE && !pieces.some(isOtherWord(index));
  const fits = isRisky
    ? isInList || isAlone || isNumber(next) || previous === "na" || previous === "no"
    : isInList ||
      isAlone ||
      isNumber(next) ||
      BEFORE_SHORT.has(previous ?? "") ||
      next === undefined ||
      AFTER_SHORT.has(next);
  return fits ? (WEEKDAYS[weekday] ?? null) : null;
}

const TEN_AFTER = new Set([
  "h",
  "hs",
  "hrs",
  "horas",
  "e",
  "em",
  "da",
  "para",
  "pra",
  "pras",
  "min",
]);

/** Um mês que tanto pode ser um como outro: "juho". */
export const SOME_MONTH = "mes?";

/** A uma letra de "maio", e palavras de verdade. */
const NOT_MAY = new Set(["mais", "maior", "mao", "meio", "raio"]);

/** "Às 10 Marcos", "às 15 junto": sem o "de", só se corrige mês que não parece outra palavra. */
const LONG_MONTH = 7;

/**
 * "25 dez", "10/mar", "3 de set", "10 de abriu". Sem um número antes, "mar", "set" e "abriu" são
 * outras palavras.
 */
function monthAfterNumber(pieces: readonly Piece[], index: number): string | null {
  const previous = pieces[index - 1]?.text;
  // "10-mar" é data. Em "às 10 - Marcos", o traço só separa.
  const isLinked =
    ["de", "/"].includes(previous ?? "") || (previous === "-" && pieces[index]?.isGlued === true);
  const isAfterNumber =
    isDayNumber(pieces, index - 1) || (isLinked && isDayNumber(pieces, index - 2));
  const typed = pieces[index]?.text ?? "";
  if (!isAfterNumber || typed.length < 3) return null;
  // "Dia 25 dez" é dezembro. "Dia 25 dez horas", "25/02 dez e meia" e "às 8:35, dez de maio", dez.
  const next = pieces[index + 1]?.text;
  const isTen =
    TEN_AFTER.has(next ?? "") ||
    pieces[index - 2]?.text === "/" ||
    (next === "de" && isMonthName(pieces[index + 2]?.text));
  if (typed === "dez" && previous !== "de" && previous !== "/" && isTen) return null;
  const exact = MONTHS.find((month) => month === typed || month.slice(0, 3) === typed);
  if (exact) return exact;
  const spellings = [typed, pieces[index]?.typed ?? ""];
  const close = MONTHS.filter(
    (month) =>
      (isLinked || month.length >= LONG_MONTH) &&
      spellings.some((one) => isOneEditAway(one, month)),
  );
  if (close[0] === "maio" && NOT_MAY.has(typed)) return null;
  return close.length > 1 ? SOME_MONTH : (close[0] ?? null);
}

const isDayNumber = (pieces: readonly Piece[], index: number): boolean => {
  const text = pieces[index]?.text ?? "";
  const isOrdinal = ORDINAL_MARKS.includes(text) && isNumber(pieces[index - 1]?.text);
  return isOrdinal || isNumber(text) || NUMBERS.has(text) || text === "primeiro";
};

const BEFORE_MONTH = new Set([
  ...["em", "de", "do", "ate", "/", "-", "mes", "desde", "ou", "comeco", "fim", "meio", "inicio"],
]);

/** "Como eu marco?" é o verbo. Sem a cedilha, só o que vem antes diz que é o mês. */
const isVerbToBook = (pieces: readonly Piece[], index: number): boolean => {
  const [piece, previous] = [pieces[index], pieces[index - 1]?.text];
  const isMonth =
    piece?.raw.includes("ç") || isNumber(previous) || BEFORE_MONTH.has(previous ?? "");
  return piece?.text === "marco" && !isMonth;
};

/** Sem o acento, "dá" é "de a", e "é" é "e". Com ele, só pode ser o verbo. */
const VERBS = new Map(Object.entries({ dá: "daria", é: "eh" }));

const PARTS_OF_DAY = new Set(["manha", "tarde", "noite"]);

/** "Com o Domingos", "seu Domingos": no singular, é gente. */
const BEFORE_NAME = new Set(["o", "do", "ao", "pelo", "seu", "sr", "senhor", "dr", "doutor"]);

/** "Num vai dar" é "não vai dar"; "num sábado" é "em um sábado". */
const AFTER_NOT = new Set(["vai", "da", "posso", "consigo", "quero", "vou", "rola", "tem", "deu"]);

function respelled(pieces: readonly Piece[], index: number): string {
  const { text, raw } = pieces[index] as Piece;
  const next = pieces[index + 1]?.text;
  const verb = VERBS.get(raw);
  if (verb) return verb;
  if (text === "domingos" && BEFORE_NAME.has(pieces[index - 1]?.text ?? "")) return "nome";
  // "Amanhã d manhã".
  if (text === "d" && PARTS_OF_DAY.has(next ?? "")) return "de";
  if (text === "num") return AFTER_NOT.has(next ?? "") ? "nao" : "em um";
  // "Dia um" e "um de maio". Nos outros lugares, "um" é artigo.
  const isFirst = next === "de" && isMonthName(pieces[index + 2]?.text);
  if (text === "um" && (pieces[index - 1]?.text === "dia" || isFirst)) return "1";
  if (isVerbToBook(pieces, index)) return "marcar";
  // "Quita feira" e "cesta feira": ao lado de "feira", só pode ser um dia.
  if (next === "feira" || next === "feiras") {
    const weekday = text === "cesta" ? "sexta" : closest(text, WEEKDAYS);
    if (weekday) return weekday;
  }
  return (
    weekdayFromShort(pieces, index) ??
    monthAfterNumber(pieces, index) ??
    ALIASES.get(text) ??
    NUMBERS.get(text)?.toString() ??
    numberAfterDay(pieces, index) ??
    corrected(text) ??
    corrected((pieces[index] as Piece).typed) ??
    text
  );
}

const ORDINAL_MARKS = ["º", "°", "o"];

/** "2ª", "3a feira", "1º": o número colado a uma letra que o torna ordinal. */
function ordinal(pieces: readonly Piece[], index: number): string | null {
  const [piece, mark] = [pieces[index], pieces[index + 1]];
  if (!piece || !mark?.isGlued || !isNumber(piece.text)) return null;
  const value = Number(piece.text);
  if (["ª", "a"].includes(mark.text) && value >= 2 && value <= 6)
    return WEEKDAYS[value - 1] ?? null;
  if (ORDINAL_MARKS.includes(mark.text) && value >= 1 && value <= 31) {
    return value === 1 ? "1o" : piece.text;
  }
  return null;
}

const wasSpelled = (piece: Piece | undefined): boolean =>
  piece !== undefined && !isNumber(piece.text);

/** "Vinte e cinco" é 25. "20 e 5", em algarismos, são dois números. */
function tens(pieces: readonly Piece[], index: number): string | null {
  const [first, and, unit] = [pieces[index], pieces[index + 1], pieces[index + 2]];
  if (!wasSpelled(first) || and?.text !== "e" || !wasSpelled(unit)) return null;
  const isInMonth = pieces[index + 3]?.text === "de" && isMonthName(pieces[index + 4]?.text);
  const isDate = isInMonth || pieces[index - 1]?.text === "dia";
  const ten = tenNamed(first?.text ?? "", isDate);
  const one = unitNamed(unit?.text ?? "");
  return ten >= 20 && one !== null ? String(ten + one) : null;
}

const NOT_TENS = new Set(["tinta", "trinca", "viste", "vinde"]);

const isMonthName = (text: string | undefined): boolean => MONTHS.includes(text ?? "");

/** Antes de "e cinco", "vinet" só pode ser vinte. Já "tinta e um corte" é tinta mesmo. */
function tenNamed(typed: string, isDate: boolean): number {
  const exact = NUMBERS.get(typed);
  if (exact !== undefined || (NOT_TENS.has(typed) && !isDate)) return exact ?? 0;
  if (isOneEditAway(typed, "vinte")) return 20;
  return isOneEditAway(typed, "trinta") ? 30 : 0;
}

/** De 1 a 9. Depois de "vinte e", "cinnco" só pode ser cinco. */
function unitNamed(typed: string): number | null {
  if (typed === "um" || typed === "uma") return 1;
  const isUnit = (value: number | undefined) => value !== undefined && value <= 9;
  const exact = NUMBERS.get(typed);
  if (exact !== undefined) return isUnit(exact) ? exact : null;
  if (typed.length < 4) return null;
  const units = [...NUMBERS].filter(([, value]) => isUnit(value)).map(([name]) => name);
  return NUMBERS.get(closest(typed, units) ?? "") ?? null;
}

function respellAll(pieces: readonly Piece[]): Word[] {
  const words: Word[] = [];
  const push = (text: string, first: number, last: number) => {
    const [start, end] = [pieces[first]?.start ?? 0, pieces[last]?.end ?? 0];
    for (const part of text.split(" ")) words.push({ text: part, start, end });
  };
  for (let index = 0; index < pieces.length; index += 1) {
    const special = tens(pieces, index);
    const numbered = ordinal(pieces, index);
    if (special !== null) {
      push(special, index, index + 2);
      index += 2;
    } else if (numbered !== null) {
      push(numbered, index, index + 1);
      index += 1;
    } else if (!isHyphenInWord(pieces, index)) {
      push(respelled(pieces, index), index, index);
    }
  }
  return words;
}

/** "Segunda-feira" e "meio-dia" perdem o hífen. "14h-16h" e "seg-sex" não. */
const isHyphenInWord = (pieces: readonly Piece[], index: number): boolean =>
  pieces[index]?.text === "-" &&
  (/^feiras?$/.test(pieces[index + 1]?.text ?? "") ||
    /^mei[oa]$/.test(pieces[index - 1]?.text ?? ""));

/** O número que vem depois destas palavras é nome, não quantidade nem hora. */
const NUMBERED = new Set([
  ...["numero", "n°", "nº", "apto", "apt", "ap", "apartamento", "sala", "bloco", "casa", "loja"],
  ...["andar", "quadra", "lote", "km", "opcao", "item", "mesa", "cep", "cpf", "tel", "fone"],
  ...["ramal", "conjunto", "cj", "nivel", "fase", "tamanho", "numeracao", "maquina", "pente"],
]);
const STREETS = new Set(["rua", "r", "av", "avenida", "alameda", "travessa", "praca", "largo"]);

/** Depois de um número, estas não são coisas contadas, mesmo terminando em "s". */
const NOT_COUNTED = new Set([
  ...["horas", "dias", "semanas", "meses", "depois", "antes", "mais", "menos", "voces", "vcs"],
  ...["apos", "pelas", "umas", "elas", "eles", "todos", "todas", "quais", "alias", "gracas"],
  ...["as", "das", "nas", "aos", "nos", "os", "dos", "mas", "tres", "seis", "dois", "duas"],
  ...["segundas", "tercas", "quartas", "quintas", "sextas", "sabados", "domingos", "ambos"],
  ...["simples", "pais", "ingles", "is", "s", "tens", "les", "uns", "entes", "vamos", "podemos"],
  ...["temos", "conseguimos", "queremos", "fechamos", "marcamos", "meus", "minhas", "nossos"],
]);
const COUNTED = new Set(["real", "conto", "pila", "ano", "%", "x", "kg", "cm", "ml", "vez", "mm"]);

/** O que se conta com artigo: "as 2 meninas". Em "às 10 Carlos", a palavra é um nome. */
const COUNTED_WITH_ARTICLE = new Set([
  ...["pessoas", "meninas", "criancas", "filhas", "irmas", "amigas", "mulheres", "mocas"],
  ...["opcoes", "vezes", "unhas", "sobrancelhas", "sessoes", "parcelas", "vagas", "datas"],
]);

/** Se o número é uma quantidade: "2 cortes", "45 reais". Em "15h30 Carlos", é a hora. */
function isCount(previous: string, isGlued: boolean, next: string): boolean {
  if (previous === "dia" || previous === "dias") return false;
  if (isGlued && (previous === "h" || previous === ":")) return false;
  if (COUNTED.has(next)) return true;
  if (/^(?:as|das|pelas)$/.test(previous)) return COUNTED_WITH_ARTICLE.has(next);
  return /^\p{L}{3,}s$/u.test(next) && !NOT_COUNTED.has(next);
}

/** Troca por `#` os números que não são dia nem hora. */
function maskCounts(words: Word[]): Word[] {
  const at = (index: number): string => words[index]?.text ?? "";
  const isGluedTo = (index: number): boolean => words[index]?.end === words[index + 1]?.start;
  const mask = (from: number, to = from) => {
    for (let index = from; index <= to; index += 1) {
      const word = words[index];
      if (word) words[index] = { ...word, text: NOT_A_TIME };
    }
  };
  for (let index = 0; index < words.length; index += 1) {
    const word = at(index);
    if (STREETS.has(word) && isNumber(at(index + 1))) {
      // "Rua 25 de Março" não é uma data.
      const isDate = at(index + 2) === "de" && MONTHS.includes(at(index + 3));
      mask(index + 1, isDate ? index + 3 : index + 1);
    } else if (word === "$") {
      mask(index + 1);
      if ([",", "."].includes(at(index + 2)) && isGluedTo(index + 1)) mask(index + 3);
    } else if (NUMBERED.has(word) && isNumber(at(index + 1))) {
      mask(index + 1);
    }
    if (!isNumber(at(index))) continue;
    const previous = at(index - 1);
    if (word.length > 4 || isCount(previous, isGluedTo(index - 1), at(index + 1))) mask(index);
    // "De 20 em 20 dias" e "a cada 15 dias" dizem o intervalo, e não um dia.
    if (previous === "cada") mask(index);
    if (at(index + 1) === "em" && at(index + 2) === word) mask(index, index + 2);
    // "15,50" e "1.500"; "98888-7777".
    const [mark, after] = [at(index + 1), at(index + 2)];
    if (isGluedTo(index) && isGluedTo(index + 1) && isNumber(after)) {
      const isHour = /^(?:as|das|pelas|ate)$/.test(previous);
      const isMinute = Number(after) > 23 && Number(after) < 60;
      // "Às 10,30" é 10:30.
      const comma = words[index + 1];
      if (mark === "," && isHour && isMinute && comma) words[index + 1] = { ...comma, text: ":" };
      // "Dia 15,16 ou 17" é uma lista.
      const isList = isHour || /^dias?$/.test(previous) || /^(?:,|ou|e)$/.test(at(index + 3));
      const isDecimal = mark === "," && after.length <= 2 && !isList;
      const isThousand = mark === "." && after.length === 3;
      const isPhone =
        mark === "-" && word.length >= 3 && after.length >= 3 && word.length + after.length >= 7;
      if (isDecimal || isThousand || isPhone) mask(index, index + 2);
    }
    // "(11) 98888-7777".
    if (at(index - 1) === "(" && at(index + 1) === ")") mask(index);
  }
  return words;
}

export const wordsOf = (text: string): Word[] => maskCounts(respellAll(cut(text)));
