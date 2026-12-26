import { expect, type Page } from "@playwright/test";
import axe from "axe-core";

/** O que uma máquina confere das regras de acessibilidade: contraste, nomes, papéis e títulos. */
const AUDIT = {
  runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
  rules: {
    // Ainda experimental: acusa a abreviação "dom" no botão que se chama "Domingo, 27 de dezembro".
    "label-content-name-mismatch": { enabled: false },
  },
};

/** O que está na tela não rola de lado, e a auditoria não acha barreira na página nem no diálogo. */
export async function expectNoBarriers(page: Page, what: string): Promise<void> {
  // No meio de uma transição, seria medido um contraste que ninguém chega a ver.
  await page.evaluate(() => document.getAnimations().forEach((animation) => animation.cancel()));
  expect.soft(await measureOverflow(page), `${what} rola de lado`).toBeLessThanOrEqual(0);
  expect.soft(await audit(page), `${what} tem barreira de acesso`).toEqual([]);
}

const measureOverflow = (page: Page): Promise<number> =>
  page.evaluate(() =>
    Math.max(
      ...[document.documentElement, ...document.querySelectorAll("dialog[open]")].map(
        ({ scrollWidth, clientWidth }) => scrollWidth - clientWidth,
      ),
    ),
  );

async function audit(page: Page): Promise<string[]> {
  await page.evaluate(axe.source);
  return page.evaluate(async (options) => {
    const { axe: auditor } = window as unknown as { axe: typeof axe };
    const { violations } = await auditor.run(options);
    return violations.flatMap(({ id, nodes }) =>
      nodes.map(({ html, failureSummary }) => `${id}: ${html} ${failureSummary}`),
    );
  }, AUDIT);
}
