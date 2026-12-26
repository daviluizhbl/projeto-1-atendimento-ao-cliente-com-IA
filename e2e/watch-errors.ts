import type { Page } from "@playwright/test";

/** Guarda o que o navegador reclamou desde a última conferência. */
export function watchErrors(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  return () => errors.splice(0);
}
