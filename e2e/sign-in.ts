import type { Page } from "@playwright/test";
import { DEMO_PASSWORD } from "../prisma/seed";

/** Preenche e envia o login. Quem chama confere aonde chegou. */
export async function signIn(page: Page, email: string, password = DEMO_PASSWORD): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}
