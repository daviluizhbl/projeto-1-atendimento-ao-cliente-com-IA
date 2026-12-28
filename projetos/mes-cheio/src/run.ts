// `npm start -- --plano barbearia --semente 1 --dias 31 --rede ruim`

import { parseArgs } from "node:util";
import { runMonth } from "./month.ts";
import { CALM, ROUGH } from "./network.ts";
import { PLANS, type PlanName } from "./plans.ts";
import { stamp } from "./record.ts";

const { values } = parseArgs({
  options: {
    plano: { type: "string", default: "barbearia" },
    semente: { type: "string", default: "1" },
    dias: { type: "string", default: "31" },
    rede: { type: "string", default: "ruim" },
    /** Mostra a conversa destas pessoas, separadas por vírgula. */
    conversa: { type: "string" },
    /** Mostra o que se dizia em volta de cada achado. */
    trechos: { type: "boolean", default: false },
  },
});

const isPlan = (name: string): name is PlanName => name in PLANS;
const { plano: plan } = values;
if (!isPlan(plan)) throw new Error(`Os planos são: ${Object.keys(PLANS).join(", ")}.`);

const started = performance.now();
const { log, digest } = await runMonth({
  plan,
  seed: Number(values.semente),
  days: Number(values.dias),
  faults: values.rede === "boa" ? CALM : ROUGH,
  onDay: (date, { findings }) => {
    const broken = findings.filter(({ level }) => level === "broken").length;
    console.error(
      `${date}  ${((performance.now() - started) / 1000).toFixed(0)} s  ${broken} quebras`,
    );
  },
});

for (const [name, count] of [...log.counts].sort(([a], [b]) => a.localeCompare(b, "pt-BR"))) {
  console.log(`${String(count).padStart(6)}  ${name}`);
}
for (const level of ["broken", "odd"] as const) {
  const found = log.findings.filter((finding) => finding.level === level);
  console.log(`\n${level === "broken" ? "Quebras" : "Estranhezas"}: ${found.length}`);
  const byRule = new Map<string, typeof found>();
  for (const finding of found)
    byRule.set(finding.rule, [...(byRule.get(finding.rule) ?? []), finding]);
  for (const [rule, findings] of byRule) {
    console.log(`  ${findings.length} × ${rule}`);
    for (const { at, who, detail } of findings.slice(0, 3)) {
      console.log(`      ${stamp(at)} ${who ?? ""}: ${detail.slice(0, 400)}`);
    }
  }
}
for (const finding of values.trechos ? log.findings : []) {
  const { at, who, rule, detail } = finding;
  console.log(`\n== ${stamp(at)} ${who ?? ""}: ${rule}: ${detail}\n${log.aroundOf(finding)}`);
}
for (const name of values.conversa?.split(",") ?? []) {
  console.log(`\n== ${name}\n${log.transcriptOf(name)}`);
}
console.log(`\nResumo ${digest}, em ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(log.findings.some(({ level }) => level === "broken") ? 1 : 0);
