import assert from "node:assert/strict";
import { test } from "node:test";
import { readWhen } from "../src/index.ts";
import { brief } from "./brief.ts";
import { CORPUS, NOW } from "./corpus.ts";

for (const { name, now = NOW, asked, open, cases } of CORPUS) {
  void test(`${name} (${cases.length} frases)`, () => {
    const wrong = cases.flatMap(([message, expected]) => {
      const read = brief(readWhen(message, { now, asked, open }), now.date);
      return read === expected
        ? []
        : [`"${message}"\n    esperado: ${expected || "nada"}\n    lido:     ${read || "nada"}`];
    });
    assert.equal(wrong.length, 0, `\n  ${wrong.join("\n  ")}`);
  });
}
