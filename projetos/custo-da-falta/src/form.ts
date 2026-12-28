import type { Business } from "./model.ts";

// Do que a pessoa digitou para os números da conta, em português: "1.200", "59,90", "R$ 60".

export type Fields = Record<keyof Business, string>;

/** O número digitado, ou nulo se não der para entender. */
export function numberFrom(typed: string): number | null {
  const text = typed.replace(/r\$|%|\s/gi, "");
  // Ponto seguido de três algarismos separa milhar; sozinho com um ou dois, é decimal.
  const thousands = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text);
  const plain = thousands ? text.replaceAll(".", "") : text;
  return /^\d+([.,]\d+)?$/.test(plain) ? Number(plain.replace(",", ".")) : null;
}

const LARGEST = { booked: 50_000, price: 100_000 };

export interface Problem {
  field: keyof Business;
  message: string;
}

const NAMES: Record<keyof Business, string> = {
  booked: "quantos horários foram marcados",
  missed: "quantos faltaram",
  filled: "em quantas faltas entrou outro cliente",
  price: "o preço médio",
  saved: "a parte que não se gasta",
};

/** A primeira coisa que impede a conta, dita de um jeito que se resolve. */
export function problemOf(fields: Fields): Problem | null {
  const read = (field: keyof Business) => numberFrom(fields[field]);
  for (const field of ["booked", "missed", "filled", "price", "saved"] as const) {
    const value = read(field);
    if (value === null) return { field, message: `Digite ${NAMES[field]}, só com números.` };
    if (["booked", "missed", "filled"].includes(field) && !Number.isInteger(value)) {
      return { field, message: `Digite ${NAMES[field]} em um número inteiro.` };
    }
  }
  const [booked, missed, filled] = [read("booked") ?? 0, read("missed") ?? 0, read("filled") ?? 0];
  if (booked === 0) return { field: "booked", message: "Digite pelo menos um horário marcado." };
  if (booked > LARGEST.booked) {
    return { field: "booked", message: "A conta vai até 50 mil horários em quatro semanas." };
  }
  if (missed > booked) {
    return {
      field: "missed",
      message: "Faltou mais gente do que marcou. Confira os dois números.",
    };
  }
  if (filled > missed) {
    return {
      field: "filled",
      message: "Entrou mais gente do que faltou. Confira os dois números.",
    };
  }
  if ((read("price") ?? 0) > LARGEST.price) {
    return { field: "price", message: "O preço vai até R$ 100 mil." };
  }
  if ((read("saved") ?? 0) > 100) {
    return { field: "saved", message: "A parte que não se gasta vai de 0 a 100%." };
  }
  return null;
}

/** Os números da conta. Só vale depois de `problemOf` não achar nada. */
export function readForm(fields: Fields): Business {
  const read = (field: keyof Business) => numberFrom(fields[field]) ?? 0;
  return {
    booked: read("booked"),
    missed: read("missed"),
    filled: read("filled"),
    price: read("price"),
    saved: read("saved") / 100,
  };
}
