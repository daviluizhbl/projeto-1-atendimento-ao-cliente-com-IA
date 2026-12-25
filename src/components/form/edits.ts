import { UNIT_SUFFIX } from "./read";

// O que o servidor mandou fica ao lado do que a pessoa digitou, em `data-saved`. Daí saem as três
// regras dos formulários:
// - quem salva manda só o que mudou, e uma tela aberta há tempo não desfaz o que outra gravou;
// - o campo em que ninguém mexeu acompanha o servidor;
// - o que não foi salvo some quando a pessoa sai da página, que o Next guarda montada.

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface FieldStart {
  value?: unknown;
  defaultValue?: string | number | readonly string[];
  checked?: boolean;
  defaultChecked?: boolean;
}

/** Só para o campo que se vira sozinho: o que o React controla já tem dono. */
export const savedText = ({ value, defaultValue = "" }: FieldStart) =>
  value === undefined && { "data-saved": String(defaultValue) };
export const savedCheck = ({ checked, defaultChecked = false }: FieldStart) =>
  checked === undefined && { "data-saved": String(defaultChecked) };

const isCheck = (field: Field): field is HTMLInputElement =>
  field.type === "checkbox" || field.type === "radio";
const read = (field: Field): string => (isCheck(field) ? String(field.checked) : field.value);
const write = (field: Field, saved: string): void => {
  if (isCheck(field)) field.checked = saved === "true";
  else field.value = saved;
};

/** Os campos marcados do formulário e o que está salvo em cada um. */
const savedFields = (form: HTMLFormElement): [Field, string][] =>
  ([...form.elements] as Field[]).flatMap((field) =>
    field.dataset.saved === undefined ? [] : [[field, field.dataset.saved]],
  );

const editsOf = (form: HTMLFormElement, name: string): Field[] =>
  savedFields(form)
    .filter(([field]) => field.name === name || field.name === name + UNIT_SUFFIX)
    .filter(([field, saved]) => read(field) !== saved)
    .map(([field]) => field);

/** De um cadastro inteiro, só o que a pessoa mudou. Os nomes são os dos campos. */
export const changesIn = <Values extends object>(
  form: HTMLFormElement,
  values: Values,
): Partial<Values> =>
  Object.fromEntries(
    Object.entries(values).filter(([name]) => editsOf(form, name).length > 0),
  ) as Partial<Values>;

/** De um grupo de caixas, o que a pessoa marcou e o que desmarcou. */
export function checksIn(form: HTMLFormElement, name: string) {
  const edits = editsOf(form, name);
  const valuesOf = (isChecked: boolean) =>
    edits.filter((field) => read(field) === String(isChecked)).map(({ value }) => value);
  return { add: valuesOf(true), remove: valuesOf(false) };
}

/** O que cada campo mostrou por último, e o que foi mandado dele. */
const shown = new WeakMap<Field, string>();
const sent = new WeakMap<Field, string>();

/** O que está indo para o servidor volta dele do jeito que ficou salvo: "60" vira "60,00". */
export const noteSent = (form: HTMLFormElement): void =>
  savedFields(form).forEach(([field]) => sent.set(field, read(field)));
/** O servidor recusou: o que foi mandado continua só na tela. */
export const forgetSent = (form: HTMLFormElement): void =>
  savedFields(form).forEach(([field]) => sent.delete(field));

/** Há algo na página que a pessoa digitou e ninguém salvou. */
export const hasEdits = (): boolean =>
  [...document.forms].some((form) =>
    savedFields(form).some(([field, saved]) => ![saved, sent.get(field)].includes(read(field))),
  );

/** O valor salvo mudou: mostra o novo, menos onde a pessoa já digitou outra coisa. */
export function followSaved(form: HTMLFormElement): void {
  for (const [field, saved] of savedFields(form)) {
    const last = shown.get(field);
    const isUntouched = [last, sent.get(field)].includes(read(field));
    if (last !== undefined && last !== saved && isUntouched) write(field, saved);
    shown.set(field, saved);
  }
}

export const dropEdits = (form: HTMLFormElement): void =>
  savedFields(form).forEach(([field, saved]) => write(field, saved));
