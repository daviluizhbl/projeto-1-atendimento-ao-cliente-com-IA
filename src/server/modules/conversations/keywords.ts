import { plain } from "@/lib/plain-text";
import type { Goal, Pending } from "./state";

// O que dá para entender sem IA. As funções `read` exigem que a frase inteira seja conhecida:
// "não quero cancelar" não é "cancelar". As `guess` procuram a palavra no meio da frase, e só
// servem para começar um fluxo, que ainda vai perguntar e confirmar tudo.

const whole = (...phrases: string[]): RegExp => new RegExp(`^(?:${phrases.join("|")})$`);
const matches = (pattern: RegExp, text: string): boolean => pattern.test(plain(text));

const NOTICES = "(?:os |as )?(?:lembretes?|mensage(?:m|ns)|avisos?)";
const PERSON = "(?:atendente|humano|pessoa|alguem|responsavel|gerente|recepcao|atendimento humano)";

const COMMANDS = {
  /** Não receber mais o que o negócio manda por conta própria. */
  stop: whole(
    "parar|parem?|stop|descadastrar",
    `(?:parar?|parem?) (?:de (?:me )?(?:mandar|enviar|receber) )?${NOTICES}`,
    `nao quero (?:mais )?(?:receber )?(?:mais )?${NOTICES}`,
    `nao me (?:mandem?|enviem?) mais ${NOTICES}`,
  ),
  resume: whole(`(?:quero |voltar a )?receber(?: ${NOTICES})?`),
  menu: whole("menu|inicio|recomecar|voltar|sair|desisto|desistir|deixa(?: pra la)?|opcoes|ajuda"),
  human: whole(
    `(?:(?:quero|queria|preciso|gostaria de|posso) )?(?:(?:falar|conversar) )?(?:com )?(?:(?:um|uma|o|a) )?${PERSON}`,
  ),
};
export type Command = keyof typeof COMMANDS;

export const isCommand = (command: Command, line: string): boolean =>
  matches(COMMANDS[command], line);

/** Com alguém esperando a equipe, só a palavra exata devolve a conversa ao robô. */
export const isMenuWord = (line: string): boolean => plain(line) === "menu";

const FILLER =
  "por favor|pfv?|(?:muito )?obrigad[oa]|obg|valeu|ok|ta|claro|isso|beleza|oi|ola|bom dia|boa tarde|boa noite";
const YES =
  "s+i+m+|s|ss|confirmo|confirmad[oa]|confirma|pode confirmar|isso mesmo|com certeza|pode sim";
const NO = "n|nn|nao|negativo|agora nao|melhor nao|infelizmente nao";
const THEN = "(?:n?ess[ea] (?:horario|hora|dia|data)|hoje|amanha|ai)";
/** "Não vou conseguir ir", "infelizmente nesse horário não posso", "não dá pra mim amanhã". */
const UNABLE = [
  `(?:(?:infelizmente )?(?:${THEN} )?|${THEN} infelizmente )`,
  "nao (?:quero|posso|poderei|irei|vou|consigo|da|vai dar(?: tempo)?)(?: mais)?",
  "(?: (?:poder|conseguir|querer))?",
  "(?: (?:(?:pra |para )?(?:ir|vir|comparecer)|(?:pra|para) mim))?",
  // Em "não dá, hoje não posso", o "hoje" é do que vem depois.
  `(?: ${THEN}(?! (?:infelizmente )?nao))?`,
].join("");

/** O que também é um "sim" claro, conforme o que se perguntou. */
const YES_TO: Record<Pending["kind"], string> = {
  book: "pode (?:marcar|agendar)",
  reschedule: "pode (?:remarcar|trocar|mudar)",
  cancel: "pode cancelar",
  attendance: "vou|irei|estarei (?:ai|la)|podem? contar(?: comigo)?|confirmo (?:a )?presenca",
  offer: "quero|eu quero|aceito|eu aceito|fico com (?:ele|ela|o horario|a vaga)",
};

/**
 * Cada frase só pode se dividir de um jeito nos pedaços acima: com "vou", "sim" e "vou sim" na
 * mesma lista, o tempo dobraria a cada repetição, e uma mensagem prenderia o worker por horas.
 */
const answer = (accepted: string, alsoAfter = ""): RegExp =>
  new RegExp(`^(?:(?:${FILLER}) )*(?:${accepted})(?: (?:${accepted}|${FILLER}${alsoAfter}))*$`);

/**
 * "Ok" e "beleza" não são um "sim": podem ser só educação, e daqui sai uma escrita na agenda.
 * Quem respondeu assim é perguntado de novo.
 */
export function readAnswer(line: string, kind: Pending["kind"]): "yes" | "no" | null {
  const yes = answer(`${YES}|${YES_TO[kind]}`, kind === "offer" ? "" : "|quero");
  if (matches(yes, line)) return "yes";
  // "Não vou poder ir", para quem perguntou se é para cancelar, quer dizer o contrário.
  return matches(answer(kind === "cancel" ? NO : `${NO}|${UNABLE}`), line) ? "no" : null;
}

/** Só é resposta se todas as linhas dizem a mesma coisa. */
export function readAnswers(lines: readonly string[], kind: Pending["kind"]): "yes" | "no" | null {
  const [first = null, ...others] = new Set(lines.map((line) => readAnswer(line, kind)));
  return others.length === 0 ? first : null;
}

/** Um "sim" ou um "não", seja qual for a pergunta. */
export const isAnswer = (lines: readonly string[]): boolean =>
  (Object.keys(YES_TO) as Pending["kind"][]).some((kind) => readAnswers(lines, kind) !== null);

/** "Não, obrigado" encerra o assunto. "Não posso, obrigado" é outra coisa. */
export const isNoThanks = (text: string): boolean =>
  matches(answer(NO), text) && matches(/\b(?:obrigad[oa]|obg|valeu)\b/, text);

const repeated = (words: string): RegExp => new RegExp(`^(?:(?:${words})(?: |$))*$`);
const ALL_GOOD = "(?:tudo|td) (?:bem|bom|certo|joia)";
const GREETING = repeated(
  `oi+e*|ola+|opa|e ai|bom dia|boa tarde|boa noite|${ALL_GOOD}|como vai|pessoal|gente|amig[oa]|voces|com`,
);
const COURTESY = repeated(
  `muito|obrigad[oa]|obg|valeu|vlw|ok|okay|blz|beleza|certo|perfeito|otimo|show|joia|ta|bom|combinado|isso|claro|pode ser|entendi|entendido|ate (?:la|mais|logo)|tchau|de nada|por nada|imagina|abraco|k+|(?:ha)+|(?:rs)+|${ALL_GOOD}|sem problemas?|nao tem problema|tranquil[oa]|por avisar|pelo aviso|poxa|que pena`,
);

/** Quem só cumprimenta quer saber o que dá para fazer. Quem só agradece não espera resposta. */
export function readCourtesy(line: string): "greeting" | "thanks" | null {
  // Só emoji ou pontuação vira texto vazio, e vale como um aceno.
  if (plain(line) === "") return "thanks";
  if (matches(GREETING, line)) return "greeting";
  return matches(COURTESY, line) ? "thanks" : null;
}

/** "Tudo bem?" cumprimenta. "Tudo bem", para quem acabou de ler alguma coisa, é um "ok". */
export const isFine = (line: string): boolean =>
  !line.includes("?") && matches(whole(ALL_GOOD), line);

export type Topic = Goal | "prices" | "info";

const WANT =
  "(?:(?:eu )?(?:quero|queria|gostaria de|preciso|vou|posso|pode|da para|da pra|como faco para|como faco pra) )?";
const THING =
  "(?: (?:um|uma|o|a|meu|minha|outro|outra|novo|nova))*(?: (?:horario|atendimento|agendamento|consulta|sessao|dia|hora|data))";

const TOPICS: Record<Topic, { exact: RegExp; loose: RegExp }> = {
  book: {
    exact: whole(`${WANT}(?:agendar|marcar|reservar)(?:${THING})?`, "novo agendamento"),
    loose: /\b(?:marc(?:ar|o|a)|agend(?:ar|o|a|amento)|reserv(?:ar|o|a))\b/,
  },
  reschedule: {
    exact: whole(
      `${WANT}(?:remarcar|reagendar)(?:${THING})?`,
      `${WANT}(?:mudar|trocar|alterar)(?: de)?${THING}`,
    ),
    loose:
      /\b(?:remarc\w+|reagend\w+|adiar)\b|\b(?:mudar|trocar|alterar)\b.{0,60}\b(?:horario|dia|hora|data|consulta)\b/,
  },
  cancel: {
    exact: whole(`${WANT}(?:cancelar|desmarcar)(?:${THING})?`),
    loose: /\b(?:cancel\w+|desmarc\w+)\b/,
  },
  prices: {
    exact: whole(
      "(?:(?:qual|quais)(?: e| sao)? (?:o |os )?)?(?:precos?|valor(?:es)?|tabela(?: de precos)?)",
      "quanto (?:custa|e|fica)",
    ),
    loose: /\b(?:precos?|valor(?:es)?|quanto (?:custa|e|fica|ta|cobram?))\b/,
  },
  info: {
    exact: whole(
      "(?:qual(?: e)? o )?horario de (?:funcionamento|atendimento)",
      "que horas (?:voces )?(?:abrem?|fecham?)",
    ),
    loose: /\b(?:que horas|horario de (?:funcionamento|atendimento)|abrem?|fecham?|abert[oa]s?)\b/,
  },
};

const topicsWhere = (field: "exact" | "loose", text: string): Topic[] =>
  (Object.keys(TOPICS) as Topic[]).filter((topic) => matches(TOPICS[topic][field], text));

export const readTopic = (line: string): Topic | null => topicsWhere("exact", line)[0] ?? null;

/** Nulo também se a frase fala de mais de um assunto. */
export function guessTopic(text: string): Topic | null {
  const topics = topicsWhere("loose", text);
  return topics.length === 1 ? (topics[0] ?? null) : null;
}

const HEALTH =
  /\b(?:emergencia|passando mal|desmai\w+|sangr\w+|infecc?\w+|inch(?:ou|ad[oa]|aco)|alergi\w+|queim(?:ou|adura)|gravida|gestante)\b/;
const BILLING =
  /\b(?:estorn\w+|reembols\w+|cobran\w+|cobrad\w+|cobraram|(?:meu|o) dinheiro de volta|devolv\w+ (?:(?:o|meu) )*dinheiro)\b/;
/** "Em duas vezes" é parcelar, e "a mais nova" é a filha. */
const TWICE =
  "(?:(?<!em )(?:duas vezes|2 vezes|2x)|em dobro|a mais(?! (?:nov|velh|barat|proxim|simpl|rapid)))";
const LOST = "nao (?:\\w+ )?(?:apareceu|aparece|caiu|consta|entrou|chegou|confirmou)";
/**
 * Dinheiro que já saiu e deu errado: "fiz o pix e não apareceu", "passaram meu cartão duas
 * vezes". Só no passado: "posso pagar em 2x?" é uma pergunta.
 */
const PAID_WRONG = new RegExp(
  [
    `\\b(?:paguei|pagamos|(?:fiz|mandei|enviei) (?:(?:o|um) )?(?:pix|pagamento|deposito|comprovante))\\b.{0,80}\\b(?:${TWICE}|${LOST})\\b`,
    // "Passado" sozinho é o do mês passado.
    `\\b(?:pass(?:ou|aram)|(?:cartao|foi|sido|ser) passad[oa]|debit(?:ou|aram|ad[oa])|descont(?:ou|aram|ad[oa]))\\b.{0,80}\\b${TWICE}\\b`,
  ].join("|"),
);
const COMPLAINT = /\b(?:reclam\w+|procon|advogad\w+|processar|indeniza\w+)\b/;

/** Assunto que é sempre de uma pessoa, com ou sem IA para perceber. */
export function readSensitive(text: string): "suporte" | "financeiro" | "reclamacoes" | null {
  if (matches(HEALTH, text)) return "suporte";
  if (matches(BILLING, text) || matches(PAID_WRONG, text)) return "financeiro";
  return matches(COMPLAINT, text) ? "reclamacoes" : null;
}

const PREFER =
  "(?:(?:(?:eu )?(?:quero|queria|prefiro|preferia)|pode ser|tem|teria) )?(?:(?:em|para|pra) )?(?:(?:um|uma) )?";
const RETHINK = {
  date: whole(
    `${PREFER}outr[oa] (?:dia|data)(?: e (?:outr[oa] )?(?:horario|hora))?(?: por favor)?`,
  ),
  time: whole(
    `${PREFER}outr[oa] (?:horario|hora)(?: (?:no|do|nesse|neste) (?:mesmo )?dia)?(?: por favor)?`,
    "(?:(?:no|nesse|neste) )?mesmo dia",
  ),
};

/** "Outro dia" ou "outro horário", sem dizer qual: o que ela quer escolher de novo. */
export const readRethink = (line: string): "date" | "time" | null =>
  (["date", "time"] as const).find((choice) => matches(RETHINK[choice], line)) ?? null;

/** O número escolhido em uma lista: "2", "opção 2". */
export function readNumber(line: string): number | null {
  const [, number] = /^(?:(?:opcao|numero|a|o) )?(\d{1,2})$/.exec(plain(line)) ?? [];
  return number ? Number(number) : null;
}

export const isAnyone = (line: string): boolean =>
  matches(
    /^(?:(?:para mim|pra mim|por mim) )?(?:tanto faz|qualquer(?: um| uma| pessoa)?|sem preferencia|quem (?:estiver|tiver) livre|o primeiro disponivel)$/,
    line,
  );
