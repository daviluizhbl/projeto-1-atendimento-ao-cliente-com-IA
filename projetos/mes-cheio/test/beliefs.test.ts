import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, learn } from "../src/beliefs.ts";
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

void test("a comparação mostra os dois lados do engano", () => {
  assert.deepEqual(compare([cut], [beard]), { ghosts: [cut], surprises: [beard] });
  assert.deepEqual(compare([cut, beard], [beard, cut]), { ghosts: [], surprises: [] });
});
