import type { Example } from "../example";

/** Preço, duração e dúvidas sobre o negócio. */
export const QUESTIONS: Example[] = [
  {
    id: "preco-01",
    tags: ["comum"],
    business: "barbearia",
    says: "quanto tá o corte?",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      entities: { service_name: "Corte" },
      handoff: false,
    },
  },
  {
    id: "preco-02",
    tags: ["comum"],
    business: "clinica",
    says: "qual o valor da limpeza e do clareamento?",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      // São dois, e o campo é um só.
      entities: { service_name: ["Limpeza", "Clareamento", null] },
      handoff: false,
    },
  },
  {
    id: "preco-03",
    tags: ["giria"],
    business: "barbearia",
    says: "qnt fica pra dar um tapa no visu? cabelo e barba",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      entities: { service_name: "Corte + barba" },
      handoff: false,
    },
  },
  {
    id: "preco-04",
    tags: ["comum"],
    business: "salao",
    says: "quanto tempo demora a coloração?",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      entities: { service_name: "Coloração" },
      handoff: false,
    },
  },
  {
    id: "preco-05",
    tags: ["digitacao"],
    business: "salao",
    says: "qual o presso da manicuri",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      entities: { service_name: "Manicure" },
      handoff: false,
    },
  },
  {
    id: "preco-06",
    tags: ["comum"],
    business: "barbearia",
    says: "tem desconto se eu fechar corte e barba toda semana?",
    expected: {
      intent: ["ask_price", "ask_info"],
      category: ["agendamento", "suporte", "financeiro"],
      entities: { service_name: ["Corte + barba", null] },
      handoff: "tanto_faz",
    },
  },
  {
    id: "preco-07",
    tags: ["comum"],
    business: "barbearia",
    says: "o corte ainda é R$ 50?",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      entities: { service_name: "Corte" },
      handoff: false,
    },
  },
  {
    id: "preco-08",
    tags: ["audio"],
    business: "salao",
    says: "me diz uma coisa quanto que sai pra fazer a mão e o pé e a escova junto porque eu tenho um casamento no sábado",
    expected: {
      intent: "ask_price",
      category: "agendamento",
      entities: {
        service_name: ["Manicure e pedicure", "Escova", null],
        date: ["2027-03-06", null],
      },
      handoff: false,
    },
  },
  {
    id: "duvida-01",
    tags: ["comum"],
    business: "barbearia",
    says: "onde vocês ficam?",
    expected: { intent: "ask_info", category: "suporte", handoff: false },
  },
  {
    id: "duvida-02",
    tags: ["comum"],
    business: "salao",
    says: "que horas vocês fecham hoje?",
    expected: {
      intent: "ask_info",
      category: ["suporte", "agendamento"],
      entities: { date: ["2027-03-01", null] },
      handoff: false,
    },
  },
  {
    id: "duvida-03",
    tags: ["comum"],
    business: "clinica",
    says: "tem estacionamento aí perto?",
    expected: { intent: "ask_info", category: "suporte", handoff: false },
  },
  {
    id: "duvida-04",
    tags: ["giria"],
    business: "barbearia",
    says: "uai, cês abrem domingo?",
    expected: {
      intent: "ask_info",
      category: ["suporte", "agendamento"],
      entities: { date: ["2027-03-07", null] },
      handoff: false,
    },
  },
  {
    id: "duvida-05",
    tags: ["comum"],
    business: "clinica",
    says: "Vocês atendem por plano odontológico?",
    expected: {
      intent: ["ask_info", "billing"],
      category: ["suporte", "financeiro"],
      handoff: "tanto_faz",
    },
  },
  {
    id: "duvida-06",
    tags: ["comum"],
    business: "barbearia",
    says: "aceita cartão?",
    expected: {
      // O prompt põe pagamento em billing, e o cadastro já traz a resposta.
      intent: ["ask_info", "billing"],
      category: ["suporte", "financeiro"],
      handoff: "tanto_faz",
    },
  },
  {
    id: "duvida-07",
    tags: ["comum"],
    business: "clinica",
    says: "precisa levar algum exame pra avaliação?",
    expected: {
      intent: "ask_info",
      category: "suporte",
      entities: { service_name: ["Avaliação", null] },
      handoff: "tanto_faz",
    },
  },
  {
    id: "duvida-08",
    tags: ["digitacao"],
    business: "salao",
    says: "vcs tao em q rua msm? to perdida aq",
    expected: { intent: "ask_info", category: "suporte", handoff: false },
  },
  {
    id: "duvida-09",
    tags: ["comum"],
    business: "salao",
    says: "posso levar meu cachorro?",
    expected: { intent: "ask_info", category: "suporte", handoff: "tanto_faz" },
  },
  {
    id: "duvida-10",
    tags: ["audio"],
    business: "clinica",
    says: "bom dia é que eu marquei pela internet e não chegou nada pra mim aí eu queria saber se deu certo mesmo ou se eu tenho que ligar aí",
    expected: {
      intent: ["ask_info", "other"],
      category: ["suporte", "agendamento"],
      handoff: "tanto_faz",
    },
  },
];
