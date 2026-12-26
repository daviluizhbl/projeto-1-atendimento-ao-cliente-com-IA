import { FILLERS, plain } from "@/lib/plain-text";
import type { PublicCatalog } from "@/server/modules/catalog/public-catalog";

// O que o negócio ensinou o robô a responder: endereço, pagamento e as respostas prontas. O
// texto é sempre o que a equipe escreveu; as palavras só dizem quando usá-lo.

export interface Fact {
  /** Qualquer uma delas chama a resposta. Como `plain` as deixa. */
  keywords: readonly string[];
  answer: string;
}

/** Mais que isto passaria do tamanho de uma mensagem do WhatsApp. */
const MAX_ANSWERS = 2;

const ADDRESS = [
  ...["endereco", "localizacao", "como chego", "como chegar", "onde e"],
  ...["onde fica", "onde ficam", "onde voces ficam", "onde voces estao"],
];
const PAYMENT = [
  ...["pagamento", "pagar", "pix", "cartao", "credito", "debito", "parcela", "parcelam"],
  // "Quero meu dinheiro de volta" é outro assunto.
  ...["aceita dinheiro", "aceitam dinheiro", "em dinheiro"],
];

/** As respostas prontas da equipe vêm antes: elas dizem mais que o cadastro. */
export const factsOf = (
  { address, paymentMethods }: PublicCatalog["business"],
  ready: readonly Fact[],
): Fact[] => [
  ...ready,
  ...(address ? [{ keywords: ADDRESS, answer: `Nosso endereço: ${address}` }] : []),
  ...(paymentMethods
    ? [{ keywords: PAYMENT, answer: `Formas de pagamento: ${paymentMethods}` }]
    : []),
];

/** Como a palavra termina no singular e no plural: cartão e cartões, útil e úteis. */
const ENDINGS: readonly [one: string, many: string][] = [
  ["", "s"],
  ["ao", "oes"],
  ["cao", "caes"],
  ["pao", "paes"],
  ["m", "ns"],
  ["al", "ais"],
  ["el", "eis"],
  ["ol", "ois"],
  ["ul", "uis"],
  ["il", "is"],
  ["il", "eis"],
  ["r", "res"],
  ["z", "zes"],
  ["es", "eses"],
];
/** "Mês" não é o plural de "me", nem "pelos" o de "pelo telefone". */
const NOT_SINGULAR: ReadonlySet<string> = new Set(["me", "pelo"]);

const swapEnding = (word: string, from: string, to: string): string[] =>
  word.endsWith(from) ? [word.slice(0, word.length - from.length) + to] : [];

/**
 * A palavra, no singular e no plural, sem dicionário. Entre as formas há as que não existem
 * ("cors"), e não fazem mal: ninguém as escreve.
 */
const formsOf = (word: string): string[] => {
  const others = ENDINGS.flatMap(([one, many]) => [
    ...swapEnding(word, one, many),
    ...swapEnding(word, many, one),
  ]);
  return [word, ...others.filter((form) => !NOT_SINGULAR.has(form))];
};

/** Inteira, no singular ou no plural. "Wi-Fi" foi guardada como "wi fi" e acha "wifi". */
function patternOf({ keywords }: Fact): RegExp {
  const phrases = keywords.map((keyword) =>
    keyword
      .split(" ")
      .map((word) => `(?:${formsOf(word).join("|")})`)
      .join(" ?"),
  );
  return new RegExp(`(?<= )(?:${phrases.join("|")})(?= )`, "g");
}

const spaced = (text: string): string => ` ${plain(text)} `;

/** O que a mensagem cita, no meio de qualquer frase. */
export const findFacts = (facts: readonly Fact[], text: string): Fact[] => {
  const said = spaced(text);
  return facts.filter((fact) => said.search(patternOf(fact)) >= 0).slice(0, MAX_ANSWERS);
};

/** Palavras de quem só está perguntando. */
const ASKING: ReadonlySet<string> = new Set([
  ...FILLERS,
  ...["e", "um", "uma", "com", "ai", "la", "me", "eu", "sao", "sobre", "saber"],
  ...["voce", "vc", "qual", "quais", "como", "onde", "quando", "forma", "local"],
  ...["ha", "existe", "possui", "possuem", "aceita", "aceitam", "faz", "fazem", "fica", "ficam"],
  ...["funciona", "gostaria", "poderia", "posso", "passa", "passar", "manda", "mandar", "dizer"],
  ...["oi", "ola", "bom", "boa", "algum", "alguma", "seu", "sua"],
]);
const isAsking = (word: string): boolean => formsOf(word).some((form) => ASKING.has(form));

/** O que a linha pergunta, se ela não diz mais nada: "vocês têm estacionamento?". */
export function readFacts(facts: readonly Fact[], line: string): Fact[] {
  const cited = findFacts(facts, line);
  if (cited.length === 0) return [];
  const rest = cited.reduce((said, fact) => said.replace(patternOf(fact), ""), spaced(line));
  const isOnlyAsking = rest.split(" ").every((word) => word === "" || isAsking(word));
  return isOnlyAsking ? cited : [];
}

const CLAUSES = /[^?!.,;]+\??/g;
/** Quem só cita não pergunta: "quero marcar, no pix". */
const QUESTION = /\b(?:aceitam?|tem|onde|qual|quais|como|existe|ha)\b/;
const isQuestion = (clause: string): boolean =>
  clause.endsWith("?") || QUESTION.test(plain(clause));

/** Uma pergunta inteira ao lado de outra coisa: "queria marcar amanhã, vocês aceitam pix?". */
export const asksBeside = (facts: readonly Fact[], line: string): boolean =>
  (line.match(CLAUSES) ?? [])
    .flatMap((clause) => clause.split(/ e /i))
    .some((clause) => isQuestion(clause) && readFacts(facts, clause).length > 0);

export const tell = (facts: readonly Fact[]): string =>
  [...new Set(facts.map(({ answer }) => answer))].slice(0, MAX_ANSWERS).join("\n\n");
