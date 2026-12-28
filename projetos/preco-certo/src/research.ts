// Os preços de que a conta depende, com a fonte de cada um. Mudou um preço, é aqui que se troca.

/** O dia em que as páginas foram lidas. */
export const READ_ON = "28/12/2026";

export interface Source {
  name: string;
  url: string;
}

// ─── WhatsApp ───────────────────────────────────────────────────────────────

export const META = {
  /** Reais por lembrete, código ou aviso entregue, e por resposta depois das mil. */
  message: 0.035,
  /** Respostas do robô ou da equipe que saem de graça, por número e por mês. */
  freeReplies: 1_000,
};

/** Mensagens do robô até o horário ficar marcado, medidas no próprio robô (`measured.test.ts`). */
export const MESSAGES = {
  /** "Quero cortar o cabelo amanhã às 15h com o Bruno", e depois "sim". */
  fewest: 2,
  /** Só pelo menu numerado, uma escolha por vez. */
  most: 7,
};

// ─── IA ─────────────────────────────────────────────────────────────────────

export interface AiModel {
  id: string;
  name: string;
  /** Dólares por milhão de tokens. */
  input: number;
  output: number;
  source: Source;
}

const ANTHROPIC: Source = {
  name: "Preços da Anthropic",
  url: "https://platform.claude.com/docs/en/about-claude/pricing",
};
const OPENAI: Source = {
  name: "Preços da OpenAI",
  url: "https://developers.openai.com/api/docs/pricing",
};

/** Do mais barato ao mais caro. O AgendaIA aceita as duas empresas. */
export const MODELS: AiModel[] = [
  { id: "haiku-5-5", name: "Claude Haiku 5.5", input: 0.1, output: 0.5, source: ANTHROPIC },
  { id: "gpt-nano", name: "GPT-5.4 nano", input: 0.2, output: 1.25, source: OPENAI },
  { id: "gpt-mini", name: "GPT-5.4 mini", input: 0.75, output: 4.5, source: OPENAI },
  { id: "sonnet-5-6", name: "Claude Sonnet 5.6", input: 2, output: 10, source: ANTHROPIC },
  { id: "opus-5-6", name: "Claude Opus 5.6", input: 4, output: 20, source: ANTHROPIC },
];

/** Estimativa para o português. Só o provedor sabe a conta exata, e ela pede uma chave. */
export const LETTERS_PER_TOKEN = 2.6;
/**
 * Tokens de cada mensagem que a IA lê. O tamanho do pedido é medido (`measured.test.ts`); a
 * resposta é estimativa: o JSON e o que o modelo pensa antes de escrevê-lo.
 */
export const READING = { input: 3_000, output: 500 };

export const DOLLAR = 5.7;
/** Imposto de quem paga em dólar com cartão. */
export const IOF = 0.035;

// ─── Receber ────────────────────────────────────────────────────────────────

export interface Receiving {
  id: string;
  name: string;
  /** Reais por cobrança. */
  each: number;
  /** Parte do valor, de 0 a 1. */
  share: number;
}

export const RECEIVING: Receiving[] = [
  { id: "pix", name: "Pix ou boleto automático", each: 1.99, share: 0 },
  { id: "card", name: "Cartão de crédito", each: 0.49, share: 0.0299 },
  { id: "hand", name: "Pix na mão, sem taxa", each: 0, share: 0 },
];

// ─── Contas fixas e impostos ────────────────────────────────────────────────

/** Reais por mês. */
export const FIXED = { server: 77.99, accountant: 159, others: 3.33 };

export interface Bracket {
  /** Receita dos últimos doze meses. */
  upTo: number;
  rate: number;
  deduction: number;
}

/** Simples Nacional, Anexo III, como vale em 2027 e 2028. */
export const BRACKETS: Bracket[] = [
  { upTo: 180_000, rate: 0.06, deduction: 0 },
  { upTo: 360_000, rate: 0.112, deduction: 9_360 },
  { upTo: 720_000, rate: 0.135, deduction: 17_640 },
  { upTo: 1_800_000, rate: 0.16, deduction: 35_640 },
  { upTo: 3_600_000, rate: 0.21, deduction: 125_640 },
  { upTo: 4_800_000, rate: 0.329, deduction: 648_000 },
];

/** Quanto da receita precisa ser folha para um serviço de software ficar no Anexo III. */
export const PAYROLL_SHARE = 0.28;
/** Salário mínimo de 2027 e teto do INSS de 2026: o de 2027 ainda não saiu. */
export const WAGE = { minimum: 1_743, ceiling: 8_475.55 };
export const INSS = 0.11;

// ─── Quem já vende ──────────────────────────────────────────────────────────

/** Quem responde ao cliente no WhatsApp: ninguém, um menu de opções ou uma IA que conversa. */
export type Answers = "none" | "menu" | "ai";

export interface Offer {
  who: string;
  answers: Answers;
  /** Reais por mês. */
  price: number;
  /** A maior equipe do plano. Nulo quando não há limite, ou a página não fala dele. */
  upTo: number | null;
  /** Reais a mais por profissional depois do primeiro. */
  perExtra?: number;
  url: string;
  note: string;
}

export const OFFERS: Offer[] = [
  {
    ...{ who: "Reservei", answers: "none", price: 34.99, upTo: 1 },
    ...{ url: "https://reservei.app.br/precos", note: "Confirma e lembra pelo WhatsApp." },
  },
  {
    ...{ who: "Reservei", answers: "ai", price: 79.9, upTo: 3 },
    ...{ url: "https://reservei.app.br/precos", note: "Até 100 respostas da IA por dia." },
  },
  {
    ...{ who: "Reservei", answers: "ai", price: 179, upTo: 10 },
    ...{ url: "https://reservei.app.br/precos", note: "Até 500 respostas da IA por dia." },
  },
  {
    ...{ who: "Agendali", answers: "none", price: 39.9, upTo: null },
    url: "https://agendali.com.br/precos/",
    note: "Lembra pelo número do próprio negócio, ligado por QR Code.",
  },
  {
    ...{ who: "Barbeiro.app", answers: "none", price: 39.9, upTo: 1 },
    ...{ url: "https://barbeiro.app/", note: "Confirma e lembra pelo WhatsApp." },
  },
  {
    ...{ who: "Barbeiro.app", answers: "ai", price: 99.9, upTo: 1 },
    url: "https://barbeiro.app/",
    note: "Número oficial. As mensagens da Meta são cobradas à parte.",
  },
  {
    ...{ who: "Gendo", answers: "none", price: 39.9, upTo: 1 },
    ...{
      url: "https://www.gendo.app/br/planos",
      note: "Preço do plano anual. 100 avisos por mês.",
    },
  },
  {
    ...{ who: "Gendo", answers: "none", price: 69.9, upTo: 2 },
    ...{
      url: "https://www.gendo.app/br/planos",
      note: "Preço do plano anual. 300 avisos por mês.",
    },
  },
  {
    ...{ who: "Gendo", answers: "none", price: 124.9, upTo: 6 },
    ...{
      url: "https://www.gendo.app/br/planos",
      note: "Preço do plano anual. 500 avisos por mês.",
    },
  },
  {
    ...{ who: "Gendo com o robô", answers: "menu", price: 69.9 + 49, upTo: 2 },
    url: "https://www.gendo.app/br/planos",
    note: "O robô de menu custa R$ 49 por mês além do plano anual.",
  },
  {
    ...{ who: "Gendo com o robô", answers: "menu", price: 124.9 + 49, upTo: 6 },
    url: "https://www.gendo.app/br/planos",
    note: "O robô de menu custa R$ 49 por mês além do plano anual.",
  },
  {
    ...{ who: "Salão Inteligente", answers: "menu", price: 59, upTo: 3 },
    url: "https://salaointeligente.com/",
    note: "Robô de opções numeradas, com confirmação e lembrete.",
  },
  {
    ...{ who: "Salão Inteligente", answers: "menu", price: 89, upTo: 10 },
    url: "https://salaointeligente.com/",
    note: "Robô de opções numeradas, com confirmação e lembrete.",
  },
  {
    ...{ who: "Salão Inteligente", answers: "ai", price: 259, upTo: null },
    url: "https://salaointeligente.com/",
    note: "800 marcações pela IA por mês. Cada uma a mais custa R$ 0,20.",
  },
  {
    ...{ who: "Agenda Fácil", answers: "ai", price: 49.9, upTo: null },
    url: "https://agendafacil.ai/",
    note: "Preço de lançamento: o normal é R$ 99,90. O número é ligado por QR Code.",
  },
  {
    ...{ who: "EasyBarber", answers: "ai", price: 59, upTo: 1 },
    ...{ url: "https://easybarber.app/", note: "IA que marca pelo WhatsApp." },
  },
  {
    ...{ who: "EasyBarber", answers: "ai", price: 149, upTo: 8 },
    ...{ url: "https://easybarber.app/", note: "IA que marca pelo WhatsApp." },
  },
  {
    ...{ who: "AttendeAI", answers: "ai", price: 197, upTo: null },
    url: "https://attendeai.ia.br/",
    note: "O plano mais barato. Marca no Google Agenda.",
  },
  {
    ...{ who: "AppBarber", answers: "none", price: 79.9, upTo: 1 },
    ...{ url: "https://www.appbarber.com.br", note: "A página não fala de robô." },
  },
  {
    ...{ who: "AppBarber", answers: "none", price: 109.9, upTo: 5 },
    ...{ url: "https://www.appbarber.com.br", note: "A página não fala de robô." },
  },
  {
    ...{ who: "AppBarber", answers: "none", price: 164.5, upTo: 15 },
    ...{ url: "https://www.appbarber.com.br", note: "A página não fala de robô." },
  },
  {
    ...{ who: "AppBarber", answers: "none", price: 219.9, upTo: null },
    ...{ url: "https://www.appbarber.com.br", note: "A página não fala de robô." },
  },
  {
    ...{ who: "Booksy", answers: "none", price: 99.99, upTo: null, perExtra: 20 },
    url: "https://biz.booksy.com/pt-br/precos",
    note: "Mais impostos, e R$ 20 por agenda a mais.",
  },
  {
    ...{ who: "Trinks", answers: "none", price: 110, upTo: 2 },
    url: "https://negocios.trinks.com/planos/",
    note: "WhatsApp e robô são pagos à parte, sem preço na página.",
  },
];

// ─── De onde veio cada premissa ─────────────────────────────────────────────

export interface Reference {
  what: string;
  value: string;
  sources: Source[];
  note: string;
}

export const REFERENCES: Reference[] = [
  {
    what: "Mensagem no WhatsApp",
    value: "R$ 0,035 por lembrete, código ou aviso. Mil respostas grátis por mês, por número",
    sources: [
      {
        name: "Regras da Meta",
        url: "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing",
      },
      {
        name: "Tabela em reais, por TobaChat",
        url: "https://www.tabnews.com.br/tobachat/quanto-custa-cada-mensagem-da-api-oficial-do-whatsapp-no-brasil-tabela-da-meta-em-reais-outubro-de-2026",
      },
      { name: "Barbeiro.app", url: "https://barbeiro.app/" },
    ],
    note: "A regra é da página da Meta. O valor em reais fica em um arquivo que não consegui abrir: vem de quem o leu.",
  },
  {
    what: "Modelo de IA",
    value: "De US$ 0,10 a US$ 4 por milhão de tokens lidos",
    sources: [ANTHROPIC, OPENAI],
    note: "Nenhum foi avaliado no AgendaIA ainda: falta saber se o mais barato dá conta.",
  },
  {
    what: "Dólar e IOF",
    value: "R$ 5,70 e 3,5%",
    sources: [
      {
        name: "Jornal do Brasil, dezembro de 2026",
        url: "https://www.jb.com.br/editorias/2026/12/04/iof-cartao-de-credito-internacional-2026-3-5-por-cento-viagem.html",
      },
    ],
    note: "O dólar ficou entre R$ 5,64 e R$ 5,77 em dezembro. Só pesa na IA.",
  },
  {
    what: "Receber",
    value: "R$ 1,99 por Pix ou boleto; R$ 0,49 mais 2,99% no cartão",
    sources: [{ name: "Asaas", url: "https://www.asaas.com/precos-e-taxas" }],
    note: "Sem mensalidade. Nos três primeiros meses é mais barato.",
  },
  {
    what: "Servidor",
    value: "R$ 77,99 por mês, na renovação",
    sources: [{ name: "Hostinger", url: "https://www.hostinger.com/br/servidor-vps" }],
    note: "2 processadores e 8 GB: o AgendaIA pede 2 e 4. O primeiro contrato sai por R$ 43,99.",
  },
  {
    what: "E-mail",
    value: "Grátis até 3 mil por mês",
    sources: [{ name: "Resend", url: "https://resend.com/pricing" }],
    note: "Só vai e-mail para a equipe: convite e senha nova.",
  },
  {
    what: "Contador",
    value: "R$ 159 por mês",
    sources: [
      {
        name: "Comparação da Nação Digital, novembro de 2026",
        url: "https://nacao.digital/blog/contabilidade-online/",
      },
      {
        name: "Comparação da Contajá, novembro de 2026",
        url: "https://contaja.com.br/blog/contador-online/",
      },
    ],
    note: "Os planos de entrada para serviços no Simples vão de R$ 119 a R$ 225.",
  },
  {
    what: "Domínio",
    value: "R$ 40 por ano",
    sources: [
      {
        name: "Homehost",
        url: "https://www.homehost.com.br/blog/dominio/registro-de-dominio-br/",
      },
    ],
    note: "É o preço do Registro.br. Entra em outras contas, a R$ 3,33 por mês.",
  },
  {
    what: "Imposto",
    value: "Simples Nacional, Anexo III: a partir de 6%",
    sources: [
      {
        name: "Tabela de 2027 e 2028, no Senado",
        url: "https://legis.senado.leg.br/norma/40180341/publicacao/40181117",
      },
      {
        name: "Lei Complementar 123, artigo 18",
        url: "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm",
      },
    ],
    note: "Vale se a folha, com o que você retira, for 28% da receita. Abaixo disso é o Anexo V, que começa em 15,5%. A CBS e o IBS já vêm dentro.",
  },
  {
    what: "INSS do dono",
    value: "11% do que retira, no mínimo sobre R$ 1.743",
    sources: [
      {
        name: "Salário mínimo de 2027",
        url: "https://ofluminense.com.br/salario-minimo-1743-2027-decreto-valor-hora-inss/",
      },
      {
        name: "Contabilizei",
        url: "https://www.contabilizei.com.br/contabilidade-online/inss-pro-labore/",
      },
    ],
    note: "A conta retira 28% da receita, ou um salário mínimo, o que for maior.",
  },
];
