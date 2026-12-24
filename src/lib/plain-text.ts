/**
 * O texto como se compara: sem acento, maiúscula, pontuação nem emoji. "Às 15h!" vira
 * "as 15h". Vírgula, barra e dois-pontos entre números ficam: fazem parte de hora e data.
 */
export const plain = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/(?<!\d)[:/]|[:/](?!\d)|[^\p{L}\p{N}\s:/]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** O começo do texto, sem partir um emoji ao meio: a IA recusaria o pedido inteiro. */
export const clip = (text: string, max: number): string =>
  text.slice(0, max).replace(/\p{Cs}$/u, "");

/** O que acompanha um nome, um dia ou uma hora sem mudar o sentido. */
export const FILLERS: ReadonlySet<string> = new Set([
  ...["a", "as", "o", "de", "da", "do", "dia", "na", "no", "para", "pra", "em", "por", "favor"],
  ...["pode", "ser", "que", "vem", "proxima", "proximo", "essa", "esse", "nessa", "nesse"],
  ...["quero", "queria", "prefiro", "tem", "horario", "entao", "manha", "tarde", "noite"],
]);

/** Palavras que não ajudam a distinguir um nome de outro. */
const EMPTY_WORDS = new Set(["a", "o", "as", "os", "e", "com", "de", "da", "do", "um", "uma"]);

const wordsOf = (text: string): string[] =>
  plain(text)
    .split(" ")
    .filter((word) => word !== "" && !EMPTY_WORDS.has(word));

const includesAll = (container: readonly string[], words: readonly string[]): boolean =>
  words.length > 0 && words.every((word) => container.includes(word));

/**
 * O item que a pessoa citou, ou nulo se nenhum ou mais de um serve: na dúvida, quem chama
 * pergunta. "barba" acha "Barba terapia"; "quero corte e barba" acha "Corte + barba", e não
 * "Corte".
 */
export function findByName<Item extends { name: string }>(
  items: readonly Item[],
  text: string,
): Item | null {
  const typed = wordsOf(text);
  const named = items.map((item) => ({ item, words: wordsOf(item.name) }));
  const equal = named.filter(({ words }) => includesAll(words, typed) && includesAll(typed, words));
  if (equal.length > 0) return only(equal);

  const cited = named.filter(({ words }) => includesAll(typed, words));
  const longest = Math.max(...cited.map(({ words }) => words.length));
  if (cited.length > 0) return only(cited.filter(({ words }) => words.length === longest));
  return only(named.filter(({ words }) => includesAll(words, typed)));
}

/** O item citado, se a pessoa não disse mais nada: "quero corte, por favor". */
export function readName<Item extends { name: string }>(
  items: readonly Item[],
  text: string,
): Item | null {
  const typed = wordsOf(text).filter((word) => !FILLERS.has(word));
  const found = findByName(items, typed.join(" "));
  return found && includesAll(wordsOf(found.name), typed) ? found : null;
}

const only = <Item>(found: readonly { item: Item }[]): Item | null =>
  found.length === 1 ? (found[0]?.item ?? null) : null;
