import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, keepWhatWasTold, learn } from "../src/beliefs.ts";
import type { Visit } from "../src/reading.ts";

const visit = (service: string, at: number, professional = "Rafael"): Visit => ({
  service,
  professional,
  at,
});
const [cut, beard] = [visit("Corte", 100), visit("Barba", 200)];

void test("marcar soma, cancelar tira, e repetir não muda nada", () => {
  const { visits } = learn([beard], { kind: "booked", visit: cut, cents: 1 }, null);
  assert.deepEqual(visits, [cut, beard]);
  assert.deepEqual(learn(visits, { kind: "booked", visit: cut, cents: 1 }, null).visits, [
    cut,
    beard,
  ]);
  assert.deepEqual(learn(visits, { kind: "cancelled", visit: cut }, null).visits, [beard]);
});

void test("remarcar troca o horário que ela aceitou trocar", () => {
  const to = visit("Corte", 300, "Bruno");
  assert.deepEqual(learn([cut, beard], { kind: "rescheduled", to }, cut).visits, [beard, to]);
});

void test("o aviso da equipe troca o do mesmo serviço, e confessa quando há dois", () => {
  const to = visit("Corte", 300);
  const notice = { kind: "notice", change: "rescheduled", visit: to } as const;
  assert.deepEqual(learn([cut, beard], notice, null), { visits: [beard, to], isAmbiguous: false });
  const other = visit("Corte", 290);
  assert.deepEqual(learn([cut, other], notice, null), { visits: [cut, to], isAmbiguous: true });
  assert.deepEqual(learn([to], notice, null).visits, [to]);
});

void test("uma mensagem antiga, lida só agora, não desfaz o que disseram ao telefone", () => {
  const [old, moved] = [visit("Corte", 300_000), visit("Corte", 400_000)];
  const told = [{ gone: old, gained: moved, at: 100_000 }];
  const after = (sentAt: number, visits = [old, moved]) =>
    keepWhatWasTold(visits, told, { kind: "booked", visit: old, cents: 1, sentAt });
  // "Marcado" saiu antes do telefonema, e ela leu depois.
  assert.deepEqual(after(99_000), [moved]);
  // Saiu depois: marcou de novo o que tinha trocado.
  assert.deepEqual(after(101_000), [old, moved]);

  // O aviso do que se combinou ao telefone sai logo em seguida. Um de mais tarde é outra história.
  const notice = { kind: "notice", change: "booked", visit: old } as const;
  assert.deepEqual(keepWhatWasTold([old, moved], told, { ...notice, sentAt: 101_000 }), [moved]);
  assert.deepEqual(keepWhatWasTold([old, moved], told, { ...notice, sentAt: 200_000 }), [
    old,
    moved,
  ]);
});

void test("a comparação mostra os dois lados do engano", () => {
  assert.deepEqual(compare([cut], [beard]), { ghosts: [cut], surprises: [beard] });
  assert.deepEqual(compare([cut, beard], [beard, cut]), { ghosts: [], surprises: [] });
});
