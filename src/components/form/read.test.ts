import { expect, it } from "vitest";
import { unitFor } from "./duration-field";
import { durationOf, textOf, UNIT_SUFFIX, wholeOf } from "./read";

function formWith(values: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  return form;
}

it("campo que não veio é texto vazio, e não a palavra null", () => {
  expect(textOf(formWith({ name: " Bia " }), "name")).toBe(" Bia ");
  expect(textOf(formWith({}), "name")).toBe("");
});

it.each([
  ["15", 15],
  [" 15 ", 15],
  ["0", 0],
  ["", null],
  ["1,5", null],
  ["-3", null],
  ["quinze", null],
])("número inteiro: '%s'", (typed, whole) => {
  expect(wholeOf(formWith({ days: typed }), "days")).toBe(whole);
});

it.each([
  [0, 1],
  [45, 1],
  [60, 1],
  [90, 1],
  [120, 60],
  [1_440, 60],
  [2_880, 1_440],
  [3_000, 60],
])("%i minutos aparecem na unidade de %i, e voltam iguais", (minutes, unit) => {
  expect(unitFor(minutes)).toBe(unit);
  const form = formWith({ notice: String(minutes / unit), [`notice${UNIT_SUFFIX}`]: `${unit}` });
  expect(durationOf(form, "notice")).toBe(minutes);
});

it("prazo que não é número segue como nulo: o servidor explica", () => {
  expect(durationOf(formWith({ notice: "logo", [`notice${UNIT_SUFFIX}`]: "60" }), "notice")).toBe(
    null,
  );
});
