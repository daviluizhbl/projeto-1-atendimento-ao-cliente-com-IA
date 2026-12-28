import { longest, rule, type Canon, type Found } from "./canon.ts";

/** O que as palavras em volta de um dia ou de uma hora dizem sobre eles. */
export type Cue =
  /** "Ou", "e", vírgula: outro item da mesma lista. */
  | "or"
  | "and"
  | "comma"
  /** Fim de frase, ou "mas": o que se dizia antes não vale para o que vem depois. */
  | "stop"
  | "question"
  /** "Não posso", "sem ser", "nem": o que não serve. */
  | "not"
  /** "Não" sozinho, que costuma falar do que veio antes: "quinta não". */
  | "no"
  /** "Posso", "queria", "tem": o que serve. */
  | "yes"
  /** "Marcar", "agendar". */
  | "book"
  /** "Remarcar", "cancelar", "mudar": fala do horário que já existe. */
  | "change"
  /** "Meu horário", "está marcado para": idem. */
  | "mine"
  /** "Em vez de". */
  | "instead"
  /** "Para", que depois de "mudar" diz o horário novo. */
  | "to"
  /** "Trabalho", "tenho aula": nesse horário não dá. */
  | "busy"
  /** "Saio às 18h", "chego às 19h": antes disso não dá. */
  | "leaving"
  /** "Casamento", "viagem": explica o pedido, e não é o que se quer. */
  | "reason"
  /** "Fui aí quinta": já foi. */
  | "was"
  /** "Quer dizer", "digo": o que vem corrige o que veio. */
  | "fix"
  | "same_day"
  | "same_hours"
  | "earliest"
  | "latest";

const SUBJECT = "(?:eu |ja |que |ai |la )?";
const CANNOT = [
  ...["posso", "consigo", "conseguiria", "poderia", "poderei", "conseguirei", "pude", "podia"],
  ...["quero", "queria", "da", "daria", "deu", "vai dar", "vai rolar", "rola", "serve", "gosto"],
  ...["vou poder", "vou conseguir", "vou estar", "vou", "irei", "estarei", "estou", "to"],
  ...["pode ser", "pode", "seria", "tenho como", "tenho", "tem como", "tem jeito", "prefiro"],
  ...["precisa ser", "atendo", "funciona para mim", "me serve", "me atende", "bate"],
];

const CUES: [cue: Cue, pattern: RegExp][] = [
  ["or", rule("ou(?: entao| ate)?|/")],
  ["and", rule("e(?: tambem)?|tambem")],
  ["comma", rule(",|\\(|\\)|-")],
  ["question", rule("\\?")],
  [
    "stop",
    rule(
      "\\.|!|;|:|\\n|mas|porem|so que|entao|porque|pq|pois|ja que|senao|se nao(?: tiver| der| rolar)?",
    ),
  ],
  // "Não tem horário quinta?" pergunta por quinta. "Não tem como quinta" recusa.
  [
    "yes",
    rule(
      "(?:voces |vcs |vc |voce )?nao (?:tem|teria|ha|sobrou|abriu|apareceu|surgiu|consegue|conseguem|conseguiria|conseguiriam)(?! (?:como|jeito|condicoes)(?: |$))",
    ),
  ],
  [
    "not",
    rule(
      `nao ${SUBJECT}(?:me )?(?:${CANNOT.join("|")})(?: ir| fazer| mais| ser| aparecer| comparecer| estar)?`,
    ),
  ],
  [
    "not",
    rule(
      "nem|sem ser|exceto|tirando|fora|a nao ser|evitar|impossivel|(?:e |fica )?(?:ruim|dificil|complicado|pessimo)",
    ),
  ],
  ["no", rule("nao")],
  [
    "yes",
    rule(
      "(?:so )?(?:posso|pode|poderia|podemos|podia|consigo|consegue|conseguem|conseguiria|quero|queria|gostaria|prefiro|preferia|preciso|da|daria|rola|rolaria|serve|tem|teria|melhor|seria|disponivel|livre|sim|vou|topo|fecha|beleza|perfeito|otimo|tranquilo|qualquer coisa)(?: ser| sim)?",
    ),
  ],
  [
    "yes",
    rule(
      "so|somente|apenas|tenho (?:disponibilidade|tempo|livre|disponivel|folga|horarios? livres?)|estou (?:livre|de folga|disponivel)",
    ),
  ],
  [
    "book",
    rule(
      "(?:marca|marcar|agenda|agendar|encaixa|encaixar|reserva|reservar|coloca|colocar|bota|botar|marcamos|agendamos)",
    ),
  ],
  [
    "change",
    rule(
      "(?:remarc|desmarc|cancel|mud|troc|transfer|adi|adiant|antecip|reagend|alter|pass)(?:ar|a|o|e|ir|em)(?: (?:de|do) (?:dia|horario|data))?",
    ),
  ],
  [
    "mine",
    rule(
      "(?:o |a )?(?:meu|minha|nosso|nossa) (?:horario|horas|consulta|sessao|corte|agendamento|marcacao|atendimento|reserva|retorno|encaixe|avaliacao)",
    ),
  ],
  [
    "mine",
    rule(
      "(?:tenho|tinha|temos|estou com|to com)(?: um| uma| o| a)? (?:horario|horas|consulta|sessao|corte|agendamento|retorno|avaliacao)(?! livres?)(?: marcad[oa]| agendad[oa])?",
    ),
  ],
  [
    "mine",
    rule(
      "(?:marcad|agendad)[oa](?: para(?: [oa])?)?|marquei(?: para(?: [oa])?)?|agendei(?: para(?: [oa])?)?|marcaram(?: para)?",
    ),
  ],
  ["instead", rule("(?:em vez|ao inves|inves|no lugar) d[eoa]s?")],
  ["to", rule("para(?: o| a)?")],
  [
    "busy",
    rule(
      "(?:trabalho|trabalhando|trampo|estudo|estudando|viajo|viajando|ocupad[oa]|em reuniao|de plantao|sem tempo|enrolad[oa])",
    ),
  ],
  [
    "busy",
    rule(
      "(?:tenho|tem|terei|vou ter|dou|dando|com) (?:um |uma )?(?:aula|aulas|reuniao|plantao|compromisso|medico|dentista|faculdade|curso|prova|escola|treino|academia|fisioterapia|terapia)",
    ),
  ],
  [
    "leaving",
    rule(
      "(?:so )?(?:saio|largo|saindo|termino|chego|chegando|volto|acabo|libero|fico livre|estou livre)(?: d[aeo] (?:trabalho|servico|trampo|aula|escola|faculdade|curso|expediente|la))?(?: em casa| la| ai)?(?: so)?",
    ),
  ],
  [
    "reason",
    rule(
      "(?:casamento|festa|formatura|viagem|voo|aniversario|evento|entrevista|batizado|ensaio|show|baile|apresentacao)",
    ),
  ],
  [
    "was",
    rule(
      "(?:fui|estive|cortei|fiz|vim|passei|paguei|comprei|faltei|liguei|mandei|falei|atendeu|atenderam|atenderao|chamaram|cortou|combinei|combinamos)",
    ),
  ],
  [
    "fix",
    rule("quer dizer|ou melhor|melhor dizendo|digo|alias|ops|corrigindo|na verdade|errei|\\*"),
  ],
  ["same_hours", rule("(?:n?[oa] )?mesmo (?:horario|horas)(?: de sempre)?")],
  ["same_day", rule("(?:n?[oa] )?mesmo dia")],
  [
    "earliest",
    rule(
      "(?:o |a )?mais (?:cedo|rapido|breve|proximo) possivel|quanto antes|o antes possivel|(?:o |n?[oa] )?(?:1o|primeira) (?:horario|horas|vaga|horinha)(?: livre| disponivel| vago| que (?:tiver|der|abrir|aparecer))?|urgente|urgencia|com urgencia|o mais cedo que (?:der|tiver)|(?:um pouco |algo |horario |mais )?mais cedo",
    ),
  ],
  [
    "latest",
    rule(
      "(?:o )?mais tarde possivel|(?:o |n?o )?ultimo (?:horario|horas|vaga)(?: livre| disponivel| do dia)?|(?:um pouco |algo |horario )mais tarde|bem tarde",
    ),
  ],
];

/** "Mais ou menos", "pelo menos" e "nada menos" não tiram ninguém da lista. */
const EXCEPT = rule("menos");
const NOT_EXCEPT = new Set(["ou", "pelo", "ao", "mais", "de", "nada"]);

/** "No trabalho", "meu trabalho": é o lugar, não quem está ocupado. */
const NOUN_BEFORE = new Set(["o", "no", "do", "meu", "ao", "pelo", "um", "de"]);

export function readCue(canon: Canon, index: number): Found<Cue> | null {
  const previous = canon.word(index - 1);
  const except = NOT_EXCEPT.has(previous) ? null : canon.read(EXCEPT, index);
  return longest<Cue>([
    except && { value: "not", next: except.next },
    ...CUES.map(([cue, pattern]) => {
      if (cue === "busy" && NOUN_BEFORE.has(previous)) return null;
      const found = canon.read(pattern, index);
      return found && { value: cue, next: found.next };
    }),
  ]);
}
