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

/** Os plurais que não são só um "s": cartões, animais, viagens, infantis. */
const PLURALS: readonly [RegExp, string][] = [
  [/(?:oes|aes|aos)$/, "ao"],
  [/([aeou])is$/, "$1l"],
  [/ns$/, "m"],
  [/il$/, "i"],
];
/** "Mês" e "gás" não estão no plural, e sem o fim virariam outra palavra. */
const SHORT = 3;

/**
 * O mesmo texto para o singular e para o plural, sem dicionário. Não é uma palavra que alguém
 * leia: "livre" e "livres" viram "livr", como "cor" e "cores" viram "cor".
 */
function withoutPlural(word: string): string {
  if (word.length <= SHORT) return word;
  const [ending, singular] = PLURALS.find(([plural]) => plural.test(word)) ?? [/[es]$/, ""];
  const shorter = word.replace(ending, singular);
  return shorter === word ? word : withoutPlural(shorter);
}

const comparable = (text: string): string => text.split(" ").map(withoutPlural).join(" ");

/** Inteira, no singular ou no plural. "Wi-Fi" foi guardada como "wi fi" e acha "wifi". */
const patternOf = ({ keywords }: Fact): RegExp =>
  new RegExp(
    `(?<= )(?:${keywords.map((word) => comparable(word).replaceAll(" ", " ?")).join("|")})(?= )`,
    "g",
  );

const spaced = (text: string): string => ` ${comparable(plain(text))} `;

/** O que a mensagem cita, no meio de qualquer frase. */
export const findFacts = (facts: readonly Fact[], text: string): Fact[] => {
  const said = spaced(text);
  return facts.filter((fact) => said.search(patternOf(fact)) >= 0).slice(0, MAX_ANSWERS);
};

/** Palavras de quem só está perguntando. */
const ASKING: ReadonlySet<string> = new Set(
  [
    ...FILLERS,
    ...["e", "os", "um", "uma", "com", "ai", "la", "me", "eu", "sao", "sobre", "saber"],
    ...["voce", "vc", "vcs", "qual", "quais", "como", "onde", "quando", "forma", "local"],
    ...["ha", "existe", "possui", "possuem", "aceita", "aceitam", "faz", "fazem", "fica", "ficam"],
    ...["funciona", "gostaria", "poderia", "posso", "passa", "passar", "manda", "mandar", "dizer"],
    ...["oi", "ola", "bom", "boa", "algum", "alguma", "seu", "sua"],
  ].map(withoutPlural),
);

/** O que a linha pergunta, se ela não diz mais nada: "vocês têm estacionamento?". */
export function readFacts(facts: readonly Fact[], line: string): Fact[] {
  const cited = findFacts(facts, line);
  if (cited.length === 0) return [];
  const rest = cited.reduce((said, fact) => said.replace(patternOf(fact), ""), spaced(line));
  const isOnlyAsking = rest.split(" ").every((word) => word === "" || ASKING.has(word));
  return isOnlyAsking ? cited : [];
}

export const tell = (facts: readonly Fact[]): string =>
  [...new Set(facts.map(({ answer }) => answer))].slice(0, MAX_ANSWERS).join("\n\n");
