import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CODE_TEMPLATE, TEMPLATE_LANGUAGE, TEMPLATES } from "./wording";

const guide = readFileSync("docs/WHATSAPP.md", "utf8");

// Quem cadastra os modelos na Meta copia do guia. Texto ou nome diferente do código só
// apareceria quando o primeiro lembrete de verdade não saísse.
describe.each(Object.values(TEMPLATES))("modelo $name", ({ name, text }) => {
  it("está no guia com o mesmo texto", () => {
    expect(guide).toContain(`### \`${name}\`\n\n> ${text}\n`);
  });

  it("respeita o que a Meta exige das variáveis", () => {
    const variables = [...text.matchAll(/\{\{(\d)\}\}/g)].map(([, position]) => Number(position));
    expect(variables).toEqual(variables.map((_, index) => index + 1));
    expect(text).not.toMatch(/^\{\{|\}\}[.!?]?$/);
  });
});

it("o guia traz o modelo do código e o idioma de todos", () => {
  expect(guide).toContain(`### \`${CODE_TEMPLATE}\`\n`);
  expect(guide).toContain(`\`${TEMPLATE_LANGUAGE}\``);
});
