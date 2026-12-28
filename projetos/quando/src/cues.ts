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
  /** "Tem aula?", "tem dentista?": quem pergunta quer; quem conta do filho não pode. */
  | "maybe_busy"
  /** "Saio às 18h", "chego às 19h": antes disso não dá. */
  | "leaving"
  /** "Preciso sair às 16h": dali em diante não dá. */
  | "deadline"
  /** "Casamento", "viagem": explica o pedido, e não é o que se quer. */
  | "reason"
  /** "Fui aí quinta": já foi. */
  | "was"
  /** "Quer dizer", "digo": o que vem corrige o que veio. */
  | "fix"
  /** "Não sei se": um "não" que não recusa nada. */
  | "aside"
  | "same_day"
  | "same_hours"
  | "earliest"
  | "latest";

const SUBJECT = "(?:eu |ja |que |ai |la )?";
const CANNOT = [
  ...["posso", "consigo", "conseguiria", "poderia", "poderei", "conseguirei", "pude", "podia"],
  ...["quero", "queria", "gosto", "vou poder", "vou conseguir", "vou estar", "vou", "irei"],
  ...["estarei", "estou", "to", "tenho como", "tenho", "prefiro", "atendo"],
];
/** Com uma interrogação no fim, estes são pedidos: "não dá pra ser sexta?". */
const WOULD_NOT = [
  ...["da", "daria", "deu", "vai dar", "vai rolar", "rola", "rolaria", "serve", "bate", "seria"],
  ...["pode ser", "podia ser", "poderia ser", "pode", "tem como", "teria como", "tem jeito"],
  ...["funciona para mim", "me serve", "me atende"],
  ...["atendem?", "abrem?", "abriram", "funcionam?", "trabalham?"],
];

/** "Quero mudar o corte" não muda o horário. */
const NOT_THE_APPOINTMENT = `(?! (?:[oa]s? |d[eoa] |meu |minha )?(?:${[
  ...["cor", "corte", "visual", "cabelo", "gel", "esmaltes?", "unhas?", "alongamento", "estilo"],
  ...["tom", "forma", "penteado", "franja", "barba", "sobrancelhas?", "cilios", "aplique", "mega"],
  ...["profissional", "barbeiro", "cabeleireir[oa]", "manicure", "dentista", "medic[oa]"],
  ...["aparelho", "borrachinhas?", "protese", "curativo", "lentes?", "oculos", "piercing", "joia"],
  ...["servico", "plano", "pacote", "produto", "endereco", "telefone", "numero", "roupa", "foto"],
  ...["pneus?", "oleo", "filtro", "tela", "peca"],
].join("|")})(?: |$))`;

const WEEKDAY = "(?:domingo|segunda|terca|quarta|quinta|sexta|sabado)";
/** "Passar" muda o horário em "passar para sexta" e "passa o de quinta". Em "passo aí", não. */
const PASSED = `(?:pass(?:ar|a|e|em)(?= (?:(?:para|meu|minha|nosso|nossa|das|(?:o |a )?(?:horario|consulta|sessao)|(?:o |a )?d[aeo]s? (?:dia|${WEEKDAY}|\\d|amanha|hoje))(?: |$)))(?! para (?:fazer|cortar|buscar|pegar|ver|deixar|pagar|conhecer|tirar|marcar)))`;

/** O que ocupa o dia de quem escreve, e que também pode ser o que o negócio vende. */
const COMMITMENT_NAME =
  "(?:aulas?|reuniao|plantao|compromisso|medico|dentista|faculdade|curso|prova|escola|treino|academia|fisioterapia|terapia|expediente|turno)";
const COMMITMENT = `(?:um |uma )?${COMMITMENT_NAME}`;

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
      "(?:voces |vcs |vc |voce )?nao (?:tem|teria|ha|sobrou|abriu|apareceu|surgiu|consegue|conseguem|conseguiriam)(?! (?:como|jeito|condicoes|problema|importancia|pressa)(?: |$))|(?:voces|vcs|vc|voce) nao (?:conseguiria|poderia|quer|querem)",
    ),
  ],
  // "Sábado eu não trabalho": nesse dia dá.
  [
    "yes",
    rule(
      "nao (?:eu )?(?:trabalho|estudo|trampo|tenho (?:aulas?|nada|compromisso|faculdade|escola|curso|plantao|trabalho|reuniao)(?: marcad[oa])?)",
    ),
  ],
  [
    "aside",
    rule(
      "nao (?:me )?(?:sei|lembro|importa|importo|recordo|tenho (?:certeza|pressa)|tem (?:problema|importancia|pressa)|esque[cq][a-z]*|entendi|vi|recebi|eh melhor|seria melhor|consegui (?:ligar|falar|ver|responder|entrar))(?: (?:bem|direito|ainda))?(?: (?:se|que)(?: eh)?)?",
    ),
  ],
  [
    "not",
    rule(
      `nao ${SUBJECT}(?:me )?(?:${[...CANNOT, ...WOULD_NOT].join("|")}|seja|sejam|for|eh)(?: ir| fazer| mais| ser| aparecer| comparecer| estar)?`,
    ),
  ],
  [
    "not",
    rule(
      "nao sei se (?:eu )?(?:consigo|posso|vou (?:poder|conseguir|estar)|vai dar|da|daria|rola)(?: ir)?",
    ),
  ],
  [
    "not",
    rule(
      "nem|sem ser|exceto|tirando|fora|a nao ser|evitar|impossivel|(?:eh? |fica )?(?:ruim|dificil|complicado|pessimo)",
    ),
  ],
  // "Sábado nem pensar" recusa o que veio antes.
  [
    "not",
    rule(
      "nem (?:pensar|a pau|morto|morta|ferrando)|de jeito (?:nenhum|algum)|sem (?:chance|condicoes)|fora de cogitacao",
    ),
  ],
  // Quem não quer esperar até segunda quer antes dela. E "não precisa ser hoje" não recusa hoje.
  ["reason", rule("nao (?:quero|posso|aguento|consigo|vou|da para) esperar(?: tanto| muito)?")],
  ["reason", rule("nao precisa(?:va)? ser")],
  ["no", rule("nao")],
  [
    "yes",
    rule(
      "(?:so )?(?:posso|pode|poderia|podemos|podia|consigo|consegue|conseguem|conseguiria|quero|queria|gostaria|prefiro|preferia|preciso|daria|rola|rolaria|serve|tem|teria|melhor|seria|disponivel|livre|sim|vou|topo|fecha|beleza|perfeito|otimo|tranquilo|qualquer coisa)(?: ser| sim)?",
    ),
  ],
  // Sem acento, "da" também é "de a". Antes destas, só pode ser o verbo.
  [
    "yes",
    rule(
      "da(?= (?:para|certo|sim|hoje|amanha|sabado|domingo|dia|as|em|n[oa]|depois|antes|algum|um|tempo|ne|\\d+|,|\\.|!|\\?)(?: |$)|$)",
    ),
  ],
  [
    "yes",
    rule(
      "so|somente|apenas|tenho (?:disponibilidade|tempo|livre|disponivel|folga|horarios? livres?)|(?:so )?(?:estou|to|fico|estarei|vou estar) (?:livre|de folga|disponivel)",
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
      `(?:(?:remarc|desmarc|cancel|transfer|adi|antecip|reagend)(?:ar|a|o|e|ir|em)|adiant(?:ar|e|em)|(?:mud|troc|alter)(?:ar|a|o|e|em)${NOT_THE_APPOINTMENT}|${PASSED})(?: (?:de|do) (?:dia|horario|data))?`,
    ),
  ],
  [
    "mine",
    rule(
      "(?:o |a )?(?:meu|minha|nosso|nossa) (?:horario|horas|consulta|sessao|corte|agendamento|marcacao|atendimento|reserva|retorno|encaixe|avaliacao)(?! (?:d[eo] )?(?:almoco|trabalho|servico|expediente|aula|escola|estudo|janta|descanso|intervalo|folga)(?: |$))",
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
  // "Nos vemos sexta" fala do que já está marcado.
  ["mine", rule("(?:nos vemos|te vejo|a gente se ve)(?: ai| la)?|confirmad[oa] para(?: [oa])?")],
  ["instead", rule("(?:em vez|ao inves|inves|no lugar) d[eoa]s?")],
  [
    "to",
    rule(
      `para(?: o| a)?|por(?: o| a)?(?! (?:favor|gentileza|volta|isso|conta|causa|enquanto|ai|hora|motivo|mim|dia|semana)(?: |$))|pel[oa](?= (?:dia|proxim[oa]|outr[oa]|${WEEKDAY})(?: |$))`,
    ),
  ],
  [
    "busy",
    rule(
      "(?:vou |to |estou |estarei |vou estar |tenho que |preciso )?(?:trabalho|trabalhando|trampo|estudo|estudando|viajo|viajando|ocupad[oa]|em reuniao|de plantao|de viagem|sem tempo|enrolad[oa])",
    ),
  ],
  ["busy", rule("(?:vou|tenho que|vou ter que|terei que|preciso) (?:trabalhar|estudar|viajar)")],
  [
    "busy",
    rule(
      "(?:meu|minha) (?:horario d[eo] (?:trabalho|servico|aula|escola|estudo|expediente)|expediente|turno|escala|jornada)",
    ),
  ],
  ["busy", rule(`(?:tenho|terei|vou ter|faco|dou|dando|(?:estou|to) com) ${COMMITMENT}`)],
  ["busy", rule("(?:tenho que|tenho de|preciso|vou ter que|terei que|vou) (?:buscar|pegar)")],
  [
    "deadline",
    rule(
      "(?:tenho que|tenho de|preciso|vou ter que|terei que) (?:sair|ir embora|terminar|acabar|(?:estar|ficar) (?:pront[oa]s?|liberad[oa]s?|livres?)|estar (?:em|n[oa]|la))(?: (?:dai|daqui|de la|ai|la|casa))?",
    ),
  ],
  [
    "deadline",
    rule(
      "(?:entro|comeco a trabalhar|pego)(?: n[oa] (?:trabalho|servico|trampo|aula|escola|faculdade|plantao))?(?= (?:so )?(?:as|la pelas|umas) \\d)",
    ),
  ],
  ["maybe_busy", rule(`tem ${COMMITMENT}`)],
  [
    "leaving",
    rule(
      "(?:so )?(?:saio|largo|saindo|termino|acabo|libero)(?: d[aeo] (?:trabalho|servico|trampo|aula|escola|faculdade|curso|expediente|la))?(?: so)?(?! de (?:ferias|viagem))",
    ),
  ],
  // "Minha aula acaba 11h30" e "o treino começa às 19h".
  [
    "leaving",
    rule(`(?:minha |meu |a |o )?${COMMITMENT_NAME} (?:so )?(?:acaba|termina|encerra)(?: so)?`),
  ],
  ["deadline", rule(`(?:minha |meu |a |o )?${COMMITMENT_NAME} comeca`)],
  // "Chego aí às 15h" é o horário que a pessoa quer.
  [
    "leaving",
    rule(
      "(?:so )?(?:chego|chegando|volto|retorno)(?: d[aeo] (?:trabalho|servico|trampo|aula|escola|faculdade|curso|viagem|ferias|la))?(?: em casa| para casa| la)?(?: so)?(?! ai(?: |$))",
    ),
  ],
  ["busy", rule("(?:saio|saindo) de viagem")],
  // "Fico livre às 18h" é daí em diante. "Fico livre na sexta" é o dia.
  [
    "leaving",
    rule(
      "(?:so )?(?:estou|to|fico|estarei|vou estar) (?:livre|disponivel)(?= (?:so )?(?:as|la pelas|por volta das|depois das|a partir das) \\d)",
    ),
  ],
  // "No dia do meu aniversário" é o dia que se quer.
  [
    "yes",
    rule(
      "n?o dia d[oae] (?:meu |minha |nosso |nossa )?(?:casamento|festa|formatura|viagem|aniversario|evento|ensaio|show|baile)",
    ),
  ],
  [
    "reason",
    rule(
      "(?:(?:tenho|terei|vou ter|tem|vai ter) (?:um |uma |o |a )?)?(?:casamento|festa|formatura|viagem|voo|aniversario|evento|entrevista|batizado|ensaio|show|baile|apresentacao)",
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

/** "Meu filho tem aula", "ela tem prova": quem fala conta por que não dá. */
const SOMEONE = new Set([
  ...["ele", "ela", "filho", "filha", "marido", "esposa", "mulher", "mae", "pai", "neto", "neta"],
  ...["sobrinho", "sobrinha", "menino", "menina", "crianca", "irmao", "irma", "namorado"],
  ...["namorada", "vo", "avo", "bebe", "pequeno", "pequena", "eles", "elas", "criancas", "filhos"],
]);

export function readCue(canon: Canon, index: number): Found<Cue> | null {
  const previous = canon.word(index - 1);
  const except = NOT_EXCEPT.has(previous) ? null : canon.read(EXCEPT, index);
  return longest<Cue>([
    except && { value: "not", next: except.next },
    ...CUES.map(([cue, pattern]) => {
      if (cue === "busy" && NOUN_BEFORE.has(previous)) return null;
      const found = canon.read(pattern, index);
      const isSomeone = cue === "maybe_busy" && SOMEONE.has(previous);
      return found && { value: isSomeone ? "busy" : cue, next: found.next };
    }),
  ]);
}
