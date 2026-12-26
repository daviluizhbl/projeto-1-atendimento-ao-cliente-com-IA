import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { loginSchema } from "@/server/modules/auth/input";
import { RESET_MINUTES, resetLinkTo, resetUrl } from "@/server/modules/auth/password-reset";
import { createToken } from "@/server/platform/crypto";
import { createPrismaClient } from "@/server/platform/db/connection";

/**
 * Cria o link de senha nova de uma conta e devolve o segredo dele. É a saída para o dono que
 * perdeu a senha, enquanto não há e-mail, e para a senha que vazou: usado o link, a antiga deixa
 * de valer e quem estava com a conta aberta sai.
 */
export async function createPasswordLink(
  prisma: PrismaClient,
  input: string,
  now = new Date(),
): Promise<string> {
  const { success, data: email, error } = loginSchema.shape.email.safeParse(input);
  if (!success) throw new Error(z.prettifyError(error));
  const user = await prisma.user.findUnique({
    where: { email, disabledAt: null },
    select: { id: true },
  });
  if (!user) throw new Error("Não há conta com este e-mail.");

  const token = createToken();
  const link = resetLinkTo(token, now);
  await prisma.passwordReset.upsert({
    where: { userId: user.id },
    create: { userId: user.id, ...link },
    update: link,
    select: { id: true },
  });
  return token;
}

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { APP_URL, DATABASE_ADMIN_URL } = process.env;
  if (!APP_URL || !DATABASE_ADMIN_URL) {
    throw new Error("Defina APP_URL e DATABASE_ADMIN_URL (veja .env.example).");
  }
  const [email] = process.argv.slice(2);
  if (!email) throw new Error("Uso: npm run password:link -- <e-mail da conta>");

  const prisma = createPrismaClient(DATABASE_ADMIN_URL);
  try {
    const token = await createPasswordLink(prisma, email);
    console.log(`Mande este link só à pessoa desta conta: quem o abrir entra no lugar dela.
Ele serve uma vez e vence em ${RESET_MINUTES} minutos.

  ${resetUrl(APP_URL, token)}
`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
