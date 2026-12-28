import type { Range } from "./model.ts";

// O que já foi medido. Cada número daqui tem fonte, e `note` diz o que ele não prova.

export interface Source {
  name: string;
  url: string;
}

export interface MeasuredRate {
  who: string;
  /** Faltas a cada 100 marcados. Uma faixa, quando a fonte dá mais de um lugar. */
  rate: Range;
  source: Source;
  note: string;
}

const at = (value: number): Range => ({ low: value, high: value });

export const RATES: MeasuredRate[] = [
  {
    who: "Salões de 15 cidades dos EUA",
    rate: { low: 0.98, high: 2.37 },
    source: {
      name: "Booksy, 2021",
      url: "https://www.salontoday.com/news/no-shows-does-your-city-have-a-high-rate",
    },
    note: "Dados de quem já usa agenda online. A empresa não diz quantos horários olhou.",
  },
  {
    who: "Salões que usam o Zenoti",
    rate: at(3),
    source: {
      name: "Zenoti, 2025",
      url: "https://www.zenoti.com/en-uk/thecheckin/salon-booking-survey-data",
    },
    note: "Relatório da própria empresa, sem o tamanho da amostra.",
  },
  {
    who: "Clínicas de estética no Zenoti",
    rate: at(5),
    source: {
      name: "Zenoti, 2025",
      url: "https://www.zenoti.com/en-uk/thecheckin/salon-booking-survey-data",
    },
    note: "Relatório da própria empresa, sem o tamanho da amostra.",
  },
  {
    who: "Consultas médicas, média de 105 estudos",
    rate: at(23),
    source: {
      name: "Dantas e outros, 2018",
      url: "https://doi.org/10.1016/j.healthpol.2018.02.002",
    },
    note: "Vai de 13% na Oceania a 43% na África.",
  },
  {
    who: "Quatro ambulatórios de São Paulo",
    rate: at(25.6),
    source: {
      name: "da Costa e outros, 2010",
      url: "https://doi.org/10.1016/j.ijmedinf.2009.09.001",
    },
    note: "Entre quem não recebeu lembrete, em 2007 e 2008. Os números vieram da tabela de Hasvold e Wootton, que resume o estudo.",
  },
];

export interface MeasuredCut {
  what: string;
  /** Quanto as faltas caíram, de 0 a 1. */
  cut: number;
  /** A margem de 95%, quando o estudo dá. */
  margin: Range | null;
  source: Source;
  note: string;
}

export const CUTS: MeasuredCut[] = [
  {
    what: "Mensagem de texto",
    cut: 0.25,
    margin: { low: 0.18, high: 0.32 },
    source: {
      name: "Robotham e outros, 2016",
      url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5093388/",
    },
    note: "16 estudos de saúde. É o número que a conta usa.",
  },
  {
    what: "Mensagem ou ligação automática",
    cut: 0.29,
    margin: null,
    source: {
      name: "Hasvold e Wootton, 2011",
      url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3188816/",
    },
    note: "15 medidas em hospitais.",
  },
  {
    what: "Alguém ligando",
    cut: 0.39,
    margin: null,
    source: {
      name: "Hasvold e Wootton, 2011",
      url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3188816/",
    },
    note: "18 medidas em hospitais. Funciona melhor, e toma o tempo de alguém.",
  },
  {
    what: "SMS em São Paulo",
    cut: 1 - 19.4 / 25.6,
    margin: null,
    source: {
      name: "da Costa e outros, 2010",
      url: "https://doi.org/10.1016/j.ijmedinf.2009.09.001",
    },
    note: "29 mil consultas. Só recebeu quem aceitou receber, então parte da diferença pode ser das pessoas, e não do lembrete.",
  },
];

/** A queda que a conta usa, com a margem de 95% da revisão. */
export const REMINDER_CUT: Range = { low: 0.18, high: 0.32 };
export const REMINDER_CUT_MIDDLE = 0.25;

/**
 * Um lembrete pelo WhatsApp no Brasil, em dezembro de 2026: US$ 0,0068, a R$ 5,70, arredondado para
 * cima. As fontes do preço e do dólar estão em `projetos/preco-certo/src/research.ts`.
 */
export const REMINDER_PRICE = 0.04;
