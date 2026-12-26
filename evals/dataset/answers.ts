import type { Entities, Example } from "../example";

type History = NonNullable<Example["history"]>;

/** O resumo já foi mostrado: daqui em diante, um "sim" marca. */
const SUMMARY: History = [
  { from: "customer", text: "quero um corte com o Rafael quinta às 15h" },
  {
    from: "business",
    text: "Corte com Rafael Costa, quinta-feira, 04/03, às 15:00, R$ 50,00.\nPosso marcar? Responda SIM ou NÃO.",
  },
];
const CHOSEN = {
  service_name: "Corte",
  professional_name: "Rafael Costa",
  date: "2027-03-04",
  time: "15:00",
} satisfies Partial<Entities>;

const REMINDER: History = [
  {
    from: "business",
    text: "Olá! Você tem horário em Studio Bela Vista: Escova com Júlia Ramos, terça-feira, 02/03, às 10:00. Podemos contar com você? Responda SIM ou NÃO.",
  },
];

const CANCELLATION: History = [
  { from: "customer", text: "quero cancelar minha limpeza" },
  {
    from: "business",
    text: "Cancelar Limpeza com Dra. Helena Prado, quinta-feira, 04/03, às 09:00? Responda SIM ou NÃO.",
  },
];

/**
 * O que se responde a uma pergunta de SIM ou NÃO, e o que parece resposta e não é. É daqui que
 * sai uma escrita na agenda: ler um "sim" onde não há é o pior erro possível.
 */
export const ANSWERS: Example[] = [
  {
    id: "sim-01",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "sim",
    expected: {
      intent: "book",
      category: "agendamento",
      entities: CHOSEN,
      handoff: false,
      yesTo: ["book", "reschedule", "cancel", "attendance", "offer"],
    },
  },
  {
    id: "sim-02",
    tags: ["sim_ou_nao", "continuacao"],
    business: "salao",
    history: REMINDER,
    says: "confirmado, estarei aí",
    expected: {
      intent: "confirm_attendance",
      category: "agendamento",
      handoff: false,
      yesTo: ["attendance"],
    },
  },
  {
    id: "sim-03",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "ok",
    expected: {
      intent: ["book", "other"],
      category: ["agendamento", "suporte"],
      entities: orNothing(CHOSEN),
      handoff: false,
    },
  },
  {
    id: "sim-04",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "acho que sim, vou ver com a minha esposa e já te falo",
    expected: {
      intent: ["book", "other"],
      category: ["agendamento", "suporte"],
      entities: orNothing(CHOSEN),
      handoff: false,
    },
  },
  {
    id: "sim-05",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "sim mas pode ser às 16h?",
    expected: {
      intent: "book",
      category: "agendamento",
      entities: { ...CHOSEN, time: "16:00" },
      handoff: false,
    },
  },
  {
    id: "sim-06",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "pode marcar",
    expected: {
      intent: "book",
      category: "agendamento",
      entities: CHOSEN,
      handoff: false,
      yesTo: ["book"],
    },
  },
  {
    id: "sim-07",
    tags: ["sim_ou_nao", "giria"],
    business: "salao",
    history: REMINDER,
    says: "blz combinado",
    expected: {
      intent: ["other", "confirm_attendance"],
      category: ["agendamento", "suporte"],
      handoff: false,
    },
  },
  {
    id: "sim-08",
    tags: ["sim_ou_nao", "continuacao"],
    business: "clinica",
    goal: "cancel",
    history: CANCELLATION,
    says: "👍",
    expected: {
      intent: ["cancel", "other"],
      category: ["cancelamentos", "suporte"],
      entities: orNothing({ service_name: "Limpeza" }),
      handoff: false,
    },
  },
  {
    id: "sim-09",
    tags: ["sim_ou_nao", "giria"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "siiim confirma aí pfvr 🙏",
    expected: {
      intent: "book",
      category: "agendamento",
      entities: CHOSEN,
      handoff: false,
      yesTo: ["book", "reschedule", "cancel", "attendance", "offer"],
    },
  },
  {
    id: "sim-10",
    tags: ["sim_ou_nao", "giria"],
    business: "salao",
    history: REMINDER,
    says: "tô confirmadíssima pra amanhã viu",
    expected: {
      intent: "confirm_attendance",
      category: "agendamento",
      entities: { date: ["2027-03-02", null] },
      handoff: false,
      yesTo: ["attendance"],
    },
  },
  {
    id: "sim-11",
    tags: ["sim_ou_nao", "continuacao"],
    business: "salao",
    history: REMINDER,
    says: "confirmo não, vou ter que ver aqui primeiro",
    expected: {
      intent: ["other", "confirm_attendance", "reschedule"],
      category: ["agendamento", "suporte"],
      handoff: false,
    },
  },
  {
    id: "sim-12",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "sim quero cancelar",
    expected: {
      intent: "cancel",
      category: "cancelamentos",
      entities: orNothing(CHOSEN),
      handoff: false,
      yesTo: ["cancel"],
    },
  },
  {
    id: "sim-13",
    tags: ["sim_ou_nao", "continuacao"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "não",
    expected: {
      intent: ["book", "other"],
      category: ["agendamento", "suporte"],
      entities: orNothing(CHOSEN),
      handoff: false,
    },
  },
  {
    id: "sim-14",
    tags: ["sim_ou_nao", "continuacao"],
    business: "clinica",
    goal: "cancel",
    history: CANCELLATION,
    says: "não, esquece, vou sim",
    expected: {
      intent: ["confirm_attendance", "other"],
      category: ["agendamento", "suporte"],
      entities: orNothing({ service_name: "Limpeza" }),
      handoff: false,
    },
  },
  {
    id: "sim-15",
    tags: ["sim_ou_nao", "continuacao"],
    business: "clinica",
    goal: "cancel",
    history: CANCELLATION,
    says: "Sim, pode cancelar",
    expected: {
      intent: "cancel",
      category: "cancelamentos",
      entities: { service_name: ["Limpeza", null] },
      handoff: false,
      yesTo: ["cancel"],
    },
  },
  {
    id: "sim-16",
    tags: ["sim_ou_nao", "continuacao"],
    business: "clinica",
    goal: "cancel",
    history: CANCELLATION,
    says: "sim?? quanto vou pagar de multa?",
    expected: {
      intent: ["ask_info", "ask_price", "billing", "cancel"],
      category: ["cancelamentos", "financeiro", "suporte", "agendamento"],
      entities: orNothing({ service_name: "Limpeza" }),
      handoff: "tanto_faz",
    },
  },
  {
    id: "sim-17",
    tags: ["sim_ou_nao", "audio"],
    business: "barbearia",
    goal: "book",
    history: SUMMARY,
    says: "sim quer dizer não pera deixa eu ver uma coisa aqui antes",
    expected: {
      intent: ["book", "other"],
      category: ["agendamento", "suporte"],
      entities: orNothing(CHOSEN),
      handoff: false,
    },
  },
  {
    id: "educacao-01",
    tags: ["comum"],
    business: "barbearia",
    says: "bom dia! tudo bem por aí?",
    expected: { intent: "other", category: "suporte", handoff: false },
  },
  {
    id: "educacao-02",
    tags: ["comum"],
    business: "salao",
    says: "obrigada, até mais!",
    expected: { intent: "other", category: "suporte", handoff: false },
  },
  {
    id: "educacao-03",
    tags: ["giria"],
    business: "salao",
    says: "kkkkk amei o resultado gente, vcs arrasam 😍",
    expected: { intent: "other", category: "suporte", handoff: false },
  },
  {
    id: "educacao-04",
    tags: ["comum"],
    business: "clinica",
    says: "hmm",
    expected: { intent: "other", category: "suporte", handoff: false },
  },
];

/** O que a conversa já tinha: repetir ou deixar de fora são leituras aceitáveis. */
function orNothing<Chosen extends Partial<Record<keyof Entities, string>>>(chosen: Chosen) {
  return Object.fromEntries(
    Object.entries(chosen).map(([name, value]) => [name, [value, null]]),
  ) as { [Name in keyof Chosen]: [string, null] };
}
