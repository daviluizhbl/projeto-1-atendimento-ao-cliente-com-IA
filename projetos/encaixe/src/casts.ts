import type { Cast } from "./generate.ts";
import type { Person } from "./puzzle.ts";

// Quem aparece em cada jogo. Cada cliente começa com uma letra, para ninguém ser confundido.

const women = (names: string): Person[] => names.split(" ").map((name) => ({ name, article: "a" }));
const men = (names: string): Person[] => names.split(" ").map((name) => ({ name, article: "o" }));

const STAFF = [...women("Carla Elis Joana Sônia"), ...men("Bruno Diego Fábio Murilo")];

const PEOPLE = [
  ...women("Ana Bia Duda Flora Iara Kelly Maya Olga Rita Vera"),
  ...men("Caio Edu Gil Hugo João Léo Nando Paulo Saulo Téo Yuri Zeca"),
];

const PETS = [
  ...women("Amora Bolota Farofa Jujuba Luna Mel Olívia Paçoca Tapioca"),
  ...men("Cacau Dengo Guga Kiko Nino Quindim Romeu Sushi Valente Zizu"),
];

export interface Theme extends Cast {
  name: string;
  /** Os clientes são bichos: quem manda o recado é o dono. */
  hasOwners: boolean;
}

/** Os serviços vão de meia hora a duas horas, e nenhum aparece em duas durações. */
export const CASTS = {
  barber: {
    ...{ name: "Barbearia", staff: STAFF, clients: PEOPLE, hasOwners: false },
    services: [["barba", "sobrancelha"], ["corte"], ["corte e barba"], ["platinado"]],
  },
  dentist: {
    ...{ name: "Dentista", staff: STAFF, clients: PEOPLE, hasOwners: false },
    services: [["revisão", "aparelho"], ["limpeza"], ["restauração"], ["canal"]],
  },
  pets: {
    ...{ name: "Pet shop", staff: STAFF, clients: PETS, hasOwners: true },
    services: [["unhas", "escovação"], ["banho"], ["banho e tosa"], ["tosa na tesoura"]],
  },
  massage: {
    ...{ name: "Massagem", staff: STAFF, clients: PEOPLE, hasOwners: false },
    services: [["pés", "ombros"], ["relaxante"], ["drenagem"], ["pedras quentes"]],
  },
  salon: {
    ...{ name: "Salão", staff: STAFF, clients: PEOPLE, hasOwners: false },
    services: [["escova", "sobrancelha"], ["corte", "manicure"], ["coloração"], ["mechas"]],
  },
  tattoo: {
    ...{ name: "Tatuagem", staff: STAFF, clients: PEOPLE, hasOwners: false },
    services: [["retoque", "inicial"], ["andorinha", "âncora"], ["rosa"], ["dragão"]],
  },
} satisfies Record<string, Theme>;
