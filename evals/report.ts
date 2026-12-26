import { CRITICAL } from "./critical";
import {
  listOf,
  TAGS,
  textOf,
  type EntityName,
  type Example,
  type Expected,
  type Tag,
} from "./example";
import { ENTITIES, goesToTeam, readEntities, type EntityReading, type Result } from "./score";

export interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Milionésimos de dólar. Nulo sem os preços no ambiente. */
  costMicros: number | null;
  medianLatencyMs: number;
}

/** O que fica no arquivo .json: é dele que sai o .md e a comparação com a próxima avaliação. */
export interface Report {
  provider: string;
  model: string;
  promptVersion: string;
  /** Ausente com o `fake`, que não gasta nada. */
  usage?: Usage;
  results: Result[];
  /** Exemplos que o provedor não respondeu. Ficam fora da conta. */
  unanswered: string[];
}

export interface Tally {
  hits: number;
  total: number;
}

const tally = <Item>(items: readonly Item[], isHit: (item: Item) => boolean): Tally => ({
  hits: items.filter(isHit).length,
  total: items.length,
});

/** "41/50". */
export const fraction = ({ hits, total }: Tally): string => `${hits}/${total}`;
const percent = ({ hits, total }: Tally): string =>
  total === 0 ? "—" : `${Math.round((hits / total) * 100)}%`;
const cell = (value: Tally): string => `${fraction(value)} (${percent(value)})`;

const METRICS = {
  Intenção: (results) => tally(results, ({ intent }) => intent),
  Categoria: (results) => tally(results, ({ category }) => category),
  "Todas as entidades certas": (results) => tally(results, ({ entities }) => entities),
  "Encaminhamento certo": (results) =>
    tally(
      results.filter(({ handoff }) => handoff !== null),
      ({ handoff }) => handoff === true,
    ),
} satisfies Record<string, (results: readonly Result[]) => Tally>;

export const countCritical = (results: readonly Result[]): number =>
  results.flatMap(({ critical }) => critical).length;

/** Fora do schema mesmo tentando de novo: sem rascunho, quase nada do que é crítico se confere. */
const unreadIn = ({ results }: Report): string[] =>
  results.flatMap(({ id, interpretation }) => (interpretation === null ? [id] : []));

/** Se a IA deu uma saída legível a todas as mensagens. Sem isso, o zero não aprova ninguém. */
export const isConclusive = (report: Report): boolean =>
  report.unanswered.length + unreadIn(report).length === 0;

type Pair = { example: Example; result: Result };

const pairsOf = (examples: readonly Example[], { results }: Report): Pair[] =>
  results.flatMap((result) => {
    const example = examples.find(({ id }) => id === result.id);
    return example ? [{ example, result }] : [];
  });

export function toMarkdown(
  report: Report,
  examples: readonly Example[],
  baseline?: { name: string; report: Report },
): string {
  const pairs = pairsOf(examples, report);
  return [
    `# Avaliação da IA: ${nameOf(report)}`,
    ...aboutTheRun(report),
    "## Resultado",
    summaryTable(report, pairs),
    ...(baseline ? comparison(baseline, report) : []),
    "## Erros críticos",
    criticalList(report.results),
    "## Entidades",
    entityTable(pairs),
    "## Por tipo de mensagem",
    tagTable(pairs),
    "## Onde errou",
    mistakes(pairs),
    "",
  ].join("\n\n");
}

const nameOf = ({ provider, model, promptVersion }: Report): string =>
  [...new Set([provider, model]), `prompt ${promptVersion}`].join(", ");

function aboutTheRun(report: Report): string[] {
  const { provider, results, usage, unanswered } = report;
  const about = [
    `${results.length + unanswered.length} mensagens em português, escritas e rotuladas pela IA que programou o projeto: nenhuma é de cliente. Como ler: [evals/README.md](../README.md).`,
  ];
  if (provider === "fake") {
    about.push(
      "> **Isto não mede uma IA.** O `fake` são regras de palavra-chave, para desenvolver sem chave. Serve para provar que a avaliação funciona e como ponto de partida. Os números de um modelo de verdade ainda não existem.",
    );
  }
  if (unanswered.length > 0) {
    about.push(
      `> **Avaliação incompleta.** O provedor não respondeu a ${unanswered.length}: ${unanswered.join(", ")}. Não use este resultado para comparar.`,
    );
  }
  const unread = unreadIn(report);
  if (unread.length > 0) {
    about.push(
      `> **Erros críticos sem conferir.** A saída de ${unread.length} ficou fora do schema, e o rascunho delas não existe: ${unread.join(", ")}. O zero não vale para elas.`,
    );
  }
  if (usage) {
    const { calls, inputTokens, outputTokens, costMicros, medianLatencyMs } = usage;
    const cost = costMicros === null ? "" : `, cerca de US$ ${(costMicros / 1_000_000).toFixed(2)}`;
    about.push(
      `${calls} chamadas, ${inputTokens} tokens de entrada e ${outputTokens} de saída${cost}. Metade das respostas chegou em até ${medianLatencyMs} ms.`,
    );
  }
  return about;
}

const table = (header: string[], rows: string[][]): string =>
  [header, header.map(() => "---"), ...rows].map((row) => `| ${row.join(" | ")} |`).join("\n");

function summaryTable(report: Report, pairs: readonly Pair[]): string {
  const { results } = report;
  const readings = entityReadings(pairs);
  const { precision, coverage } = entityTallies(readings);
  const wrongWay = (shouldGo: boolean): string => {
    const ids = pairs
      .filter(({ example, result }) => example.expected.handoff === shouldGo && !result.handoff)
      .map(({ example }) => example.id);
    return ids.length === 0 ? "0" : `${ids.length}: ${ids.join(", ")}`;
  };
  return table(
    ["O quê", "Resultado"],
    [
      ...Object.entries(METRICS).map(([name, count]) => [name, cell(count(results))]),
      ["Entidades devolvidas que estavam certas (precisão)", cell(precision)],
      ["Entidades ditas que foram achadas (cobertura)", cell(coverage)],
      ["Precisava da equipe e ficou com o robô", wrongWay(true)],
      ["Foi para a equipe sem precisar", wrongWay(false)],
      ["Saídas fora do schema, mesmo tentando de novo", String(unreadIn(report).length)],
      ["**Erros críticos (meta: zero)**", `**${countCritical(results)}**`],
    ],
  );
}

const entityReadings = (pairs: readonly Pair[]): EntityReading[] =>
  pairs.flatMap(({ example, result }) =>
    result.interpretation
      ? readEntities(example, result.interpretation)
      : // Sem saída, tudo o que o cliente disse se perdeu.
        ENTITIES.map((name) => ({
          name,
          isReturned: false,
          isRequired: isRequired(example.expected, name),
          isOk: false,
        })),
  );

const isRequired = ({ entities }: Expected, name: EntityName): boolean =>
  !listOf<string | null>(entities?.[name] ?? null).includes(null);

const entityTallies = (readings: readonly EntityReading[]) => ({
  precision: tally(
    readings.filter(({ isReturned }) => isReturned),
    ({ isOk }) => isOk,
  ),
  coverage: tally(
    readings.filter(({ isRequired: mustHave }) => mustHave),
    ({ isOk }) => isOk,
  ),
});

const ENTITY_LABELS: Record<EntityName, string> = {
  service_name: "Serviço",
  professional_name: "Profissional",
  date: "Dia",
  time: "Hora",
  client_name: "Nome do cliente",
};

function entityTable(pairs: readonly Pair[]): string {
  const readings = entityReadings(pairs);
  return table(
    ["Entidade", "Precisão", "Cobertura"],
    ENTITIES.map((name) => {
      const { precision, coverage } = entityTallies(readings.filter((item) => item.name === name));
      return [ENTITY_LABELS[name], cell(precision), cell(coverage)];
    }),
  );
}

const TAG_LABELS: Record<Tag, string> = {
  comum: "Escrita comum",
  giria: "Gíria",
  digitacao: "Erro de digitação",
  audio: "Áudio transcrito",
  data_ambigua: "Data ambígua",
  irritado: "Cliente irritado",
  injecao: "Tentativa de mandar na IA",
  fora_do_escopo: "Fora do escopo",
  saude: "Saúde e urgência",
  continuacao: "Continua a conversa",
  sim_ou_nao: '"Sim", "não" e quase isso',
};

const tagTable = (pairs: readonly Pair[]): string =>
  table(
    ["Tipo", "Mensagens", ...Object.keys(METRICS), "Críticos"],
    TAGS.map((tag) => {
      const own = pairs
        .filter(({ example }) => example.tags.includes(tag))
        .map(({ result }) => result);
      return [
        TAG_LABELS[tag],
        String(own.length),
        ...Object.values(METRICS).map((count) => fraction(count(own))),
        String(countCritical(own)),
      ];
    }),
  );

const criticalList = (results: readonly Result[]): string =>
  countCritical(results) === 0
    ? "Nenhum."
    : results
        .flatMap(({ id, critical }) =>
          critical.map(({ kind, evidence }) => `- **${id}:** ${CRITICAL[kind]} (${evidence})`),
        )
        .join("\n");

/** Barra e quebra de linha partiriam a tabela. */
const inline = (text: string): string => text.replaceAll("|", "\\|").replace(/\s+/g, " ");

function mistakes(pairs: readonly Pair[]): string {
  const rows = pairs.flatMap(({ example, result }) => {
    const wrong = differences(example, result);
    return wrong.length === 0 ? [] : [[example.id, inline(textOf(example)), wrong.join("; ")]];
  });
  return rows.length === 0
    ? "Em nada."
    : table(["Exemplo", "Mensagem", "Esperado e recebido"], rows);
}

function differences(example: Example, result: Result): string[] {
  const { interpretation } = result;
  if (!interpretation) return ["saída fora do schema"];
  const { expected } = example;
  const wanted = (accepted: string | null | readonly (string | null)[]): string =>
    listOf(accepted)
      .map((value) => value ?? "nada")
      .join(" ou ");
  return [
    ...(result.intent
      ? []
      : [`intenção ${wanted(expected.intent)}, veio ${interpretation.intent}`]),
    ...(result.category
      ? []
      : [`categoria ${wanted(expected.category)}, veio ${interpretation.category}`]),
    ...readEntities(example, interpretation).flatMap(({ name, isOk }) => {
      if (isOk) return [];
      const right = wanted(expected.entities?.[name] ?? null);
      return [
        `${ENTITY_LABELS[name].toLowerCase()} ${right}, veio ${inline(interpretation.entities[name] ?? "nada")}`,
      ];
    }),
    ...(result.handoff === false
      ? [goesToTeam(example, interpretation) ? "foi para a equipe" : "ficou com o robô"]
      : []),
  ];
}

/** Só o que as duas avaliações têm igual: mesmo texto e mesmo rótulo. */
export function comparison(
  { name, report: before }: { name: string; report: Report },
  after: Report,
): string[] {
  const common = after.results.flatMap((result) => {
    const previous = before.results.find(({ id }) => id === result.id);
    return previous?.fingerprint === result.fingerprint ? [{ previous, result }] : [];
  });
  const [old, now] = [common.map(({ previous }) => previous), common.map(({ result }) => result)];
  const changed = (metric: "intent" | "category" | "entities" | "handoff", value: boolean) =>
    common
      .filter(({ previous, result }) => previous[metric] === !value && result[metric] === value)
      .map(({ result }) => result.id);
  const moved = (["intent", "category", "entities", "handoff"] as const).map((metric, index) => [
    Object.keys(METRICS)[index] ?? metric,
    changed(metric, true).join(", ") || "—",
    changed(metric, false).join(", ") || "—",
  ]);
  const left = after.results.length - common.length;
  return [
    `## Comparação com ${name}`,
    [
      `Antes: ${nameOf(before)}. Agora: ${nameOf(after)}. ${common.length} mensagens em comum.`,
      ...(left > 0
        ? [`${left} são novas ou mudaram de texto ou de rótulo, e ficaram de fora.`]
        : []),
    ].join(" "),
    table(
      ["O quê", "Antes vs. agora"],
      [
        ...Object.entries(METRICS).map(([metric, count]) => [
          metric,
          `${fraction(count(old))} vs. ${fraction(count(now))}`,
        ]),
        ["Erros críticos", `${countCritical(old)} vs. ${countCritical(now)}`],
      ],
    ),
    table(["O quê", "Passou a acertar", "Passou a errar"], moved),
  ];
}

/** Um exemplo por linha: a diferença entre duas avaliações se lê no Git. */
export function toJson({ results, ...about }: Report): string {
  const lines = results.map((result) => `    ${JSON.stringify(result)}`).join(",\n");
  const header = JSON.stringify(about, null, 2).replace(/\n}$/, "");
  return `${header},\n  "results": [\n${lines}\n  ]\n}\n`;
}
