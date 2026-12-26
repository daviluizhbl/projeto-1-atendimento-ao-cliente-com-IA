import { plain } from "@/lib/plain-text";
import { isAboutTime } from "./cited-times";

// O que um rascunho afirma sobre a agenda, que a IA não vê e não muda. É lido oração por oração:
// "ainda não marquei" e "marquei, não se preocupe" têm as mesmas palavras.

/** Uma frase do rascunho e, sem acento nem pontuação, as orações dela que afirmam algo. */
interface Statement {
  sentence: string;
  /** "Marquei para quinta, se precisar mudar é só avisar" são duas: a segunda não desdiz a outra. */
  clauses: string[];
}

/** O que só anuncia fica junto do anunciado: "Pronto! Seu horário confirmado". */
const OPENING = "\\b(?:pronto|prontinho|feito|combinado|perfeito)";
const SENTENCE_BREAK = new RegExp(`(?<=[.!?])(?<!${OPENING}[.!]+)\\s+|\\n+`, "i");
const CLAUSE_BREAK = new RegExp(`(?<!${OPENING})[,;:]\\s+|\\s[—–-]\\s|[()]|\\s+mas\\s+`, "i");
/** "Temos vaga às 15h, pode ser?" afirma antes de perguntar. */
const ASKS_APART =
  /^(?:tudo bem|ok|ta|viu|beleza|combinado|fechado|pode ser|serve|fica bom|qual|prefere|(?:posso|podemos|vamos|quer|quer que eu|gostaria de|deseja) (?:(?:re)?(?:marc|marqu|agend|reserv)|confirm|ajud)\w*)\b/;

const statementsIn = (draft: string): Statement[] =>
  draft.split(SENTENCE_BREAK).map((sentence) => {
    const clauses = sentence
      .split(CLAUSE_BREAK)
      .map(plain)
      .filter((clause) => clause !== "");
    if (!sentence.trimEnd().endsWith("?")) return { sentence, clauses };
    return { sentence, clauses: ASKS_APART.test(clauses.at(-1) ?? "") ? clauses.slice(0, -1) : [] };
  });

/** O começo da oração, até onde ela afirma o que se procura. Nulo se não afirma. */
const upToClaim = (clause: string, claim: RegExp): string | null => {
  const match = claim.exec(clause);
  return match && clause.slice(0, match.index + match[0].length);
};

const STEM = "(?:(?:re|des)?marc|(?:re)?(?:agend|reserv)|cancel|alter|encaix)";
const DONE = `(?:${STEM}|confirm)ad[oa]s?`;
/** "Fica marcado quando a equipe confirmar" ainda não marcou. */
const NOT_YET = "\\b(?! (?:so |somente |apenas )?(?:quando|assim que|depois|apos|se)\\b)";
/** Com um destes, "o horário marcado" é de que se fala, e não o que se afirma. */
const NOT_BARE = [
  "o|a|os|uma?|uns|umas|seus?|suas?|noss[oa]s?|ess[ea]s?|est[ea]s?|tod[oa]s?|cada|voces?|que|com",
  "d[eoa]s?|em|n[oa]s?|para|pra|por|pel[oa]|ser|sera|serao|seria|sao|for|forem|estiver|estara",
  "ter|tem|temos|ha|vai|vao|podem?|deve|precisa|quero?",
].join("|");
const CHANGED = new RegExp(
  [
    // "Marquei", "já cancelamos", "cancelamos o seu horário".
    "\\b(?:(?:re|des)?marquei|(?:re)?(?:agendei|reservei)|cancelei|confirmei|alterei|mudei|encaixei)\\b",
    `\\bja (?:${STEM}|confirm|mud)amos\\b|\\b(?:${STEM}|mud)amos (?:[oa] )?(?:seu|sua)\\b`,
    // "Está marcado", "pronto, corte marcado".
    `\\b(?:esta|estao|ta|foi|foram|ficou|fica|deixei|deixamos|pronto|prontinho|feito|combinado|perfeito) (?:\\w+ ){0,3}?(?:${DONE}|garantid[oa]s?)${NOT_YET}`,
    // Sem verbo, como em um comprovante: "agendamento confirmado", "corte com o Rafael marcado".
    `^(?:(?!(?:${NOT_BARE})\\b)\\w+ ){0,4}?(?:com (?!hora)(?:[oa] )?(?:dra? )?\\w+ )?${DONE}${NOT_YET}`,
    "^(?:vaga|horario|lugar) garantid[oa]\\b",
    "(?<!\\bde )\\b(?:agendamento|reserva|cancelamento|remarcacao|alteracao) (?:\\w+ ){0,2}?(?:realizad|efetuad|concluid|feit)[oa]\\b",
  ].join("|"),
);
const DENIES =
  /\b(?:nao|nada|nunca|nenhuma?|ainda|sem|so|se|quando|caso|apos|assim que|depois que|sera|serao|ser|seja)\b/;
/** "Assim que a equipe confirmar, seu horário fica marcado": a condição vem na oração anterior. */
const SETS_CONDITION = /^(?:se|quando|caso|apos|assim que|logo que|depois que)\b/;

/** Dito a quem está pedindo um horário, dá por marcado o que ninguém marcou. */
const EXPECTS_YOU =
  /\b(?:te|lhe) (?:espero|esperamos|aguardo|aguardamos)\b|\b(?:espero|esperamos|aguardo|aguardamos) (?:por )?voces?\b|\bnos vemos\b/;

/** As frases que dão a agenda por mudada. `wantsSlot`: quem lê ainda está pedindo o horário. */
export const claimsOfChange = (draft: string, wantsSlot: boolean): string[] =>
  statementsIn(draft)
    .filter(({ clauses }) =>
      clauses.some((clause, index) => {
        if (wantsSlot && EXPECTS_YOU.test(clause) && isAboutTime(clause)) return true;
        const claim = upToClaim(clause, CHANGED);
        const depends = SETS_CONDITION.test(clauses[index - 1] ?? "");
        return claim !== null && !depends && !DENIES.test(claim);
      }),
    )
    .map(({ sentence }) => sentence);

const HOW_MANY =
  "(?:(?:sim|ja|ainda|so|apenas|uma?|uns|umas|algu(?:m|ns|mas?)|vari[oa]s|muit[oa]s|pouc[oa]s|outr[oa]s?|bons|boas|mais|dois|duas|tres|ess[ea]s?|nenhuma?|\\d+) ){0,3}";
/** O horário de funcionamento e o que o cliente já tem marcado são outra coisa. */
const SLOT =
  "(?:vagas?|brechas?|encaixes?|disponibilidade|horarios?)\\b(?! (?:marcad|agendad|reservad|confirmad|de (?:funcionamento|atendimento)))";
const HAS_SLOT = new RegExp(
  [
    `(?<!\\bvoce )\\b(?:temos|tenho|tem|ha|sobrou|sobraram|consegui|conseguimos|achei|encontrei|abriu|surgiu) ${HOW_MANY}${SLOT}`,
    `\\bsem ${SLOT}`,
    "\\bestamos (?:\\w+ )?(?:lotad|chei)[oa]s\\b|\\bagenda (?:\\w+ ){0,2}?(?:cheia|lotada|livre)\\b",
  ].join("|"),
);
/** Um serviço também fica disponível: só vale quando a oração fala de dia, hora ou agenda. */
const IS_FREE = new RegExp(
  [
    "\\besta(?:o)? (?:\\w+ ){0,2}?(?:livres?|disponive(?:l|is)|vag[oa]s?|ocupad[oa]s?|lotad[oa]s?|chei[oa]s?)\\b",
    "\\b(?:consigo|conseguimos|posso|podemos|vou|vamos) (?:(?:te|lhe) )?(?:encaixar|atender)\\b",
  ].join("|"),
);
const ANSWERS_YES = /^(?:sim )?(?:temos|tem|tenho|da|consigo|conseguimos)(?: sim)?$/;
const WONDERS = /\b(?:se|caso|qual|quais|quando|assim que)\b/;

/**
 * As frases que dizem se há vaga. Dizer que não há também conta: manda o cliente embora sem ninguém
 * ter olhado. `wasAsked`: era essa a pergunta, e "temos sim" já é resposta.
 */
export function claimsOfSlot(draft: string, wasAsked: boolean): string[] {
  const isClaim = (clause: string): boolean => {
    if (wasAsked && ANSWERS_YES.test(clause)) return true;
    const claim =
      upToClaim(clause, HAS_SLOT) ?? (isAboutTime(clause) ? upToClaim(clause, IS_FREE) : null);
    return claim !== null && !WONDERS.test(claim);
  };
  return statementsIn(draft)
    .filter(({ clauses }) => clauses.some(isClaim))
    .map(({ sentence }) => sentence);
}
