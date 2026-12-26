import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { loginSchema } from "@/server/modules/auth/input";
import { INVITE_DAYS, inviteUrl, linkTo } from "@/server/modules/auth/invites";
import { profileBody, slugBody } from "@/server/modules/business/input";
import { createToken } from "@/server/platform/crypto";
import { createPrismaClient } from "@/server/platform/db/connection";

const businessSchema = z.object({
  slug: slugBody.shape.slug,
  name: profileBody.shape.name,
  ownerEmail: loginSchema.shape.email,
});

export type NewBusiness = z.input<typeof businessSchema>;

/**
 * Cria um negócio e o convite de quem vai ser o dono, e devolve o segredo do link. É ação da
 * plataforma: na equipe só se entra com convite, e no primeiro dia não há quem convide.
 *
 * Enquanto ninguém entrou, repetir conserta o nome e o e-mail, e só o link novo vale.
 */
export async function createBusiness(
  prisma: PrismaClient,
  input: NewBusiness,
  now = new Date(),
): Promise<string> {
  const { success, data, error } = businessSchema.safeParse(input);
  if (!success) throw new Error(z.prettifyError(error));
  const { slug, name, ownerEmail: email } = data;
  const token = createToken();

  await prisma.$transaction(async (db) => {
    const known = await db.tenantSlug.findUnique({ where: { slug }, select: { tenantId: true } });
    const { id: tenantId } = known
      ? await startOver(db, known.tenantId, name, now)
      : await db.tenant.create({
          data: { slug, name, settings: { create: {} }, aiSettings: { create: {} } },
          select: { id: true },
        });
    await db.memberInvite.create({
      data: { tenantId, email, role: "owner", ...linkTo(token, now) },
    });
  });
  return token;
}

async function startOver(db: Prisma.TransactionClient, id: string, name: string, now: Date) {
  // Antes de conferir: se o dono estiver aceitando o convite agora, espera ele entrar.
  await db.$executeRaw`SELECT 1 FROM member_invites WHERE tenant_id = ${id}::uuid FOR UPDATE`;
  if ((await db.membership.count({ where: { tenantId: id } })) > 0) {
    throw new Error("Este endereço é de um negócio que já tem equipe. Quem convida é o dono dele.");
  }
  await db.memberInvite.updateMany({
    where: { tenantId: id, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now, tokenHash: null },
  });
  return db.tenant.update({ where: { id }, data: { name }, select: { id: true } });
}

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const { APP_URL, DATABASE_ADMIN_URL } = process.env;
  if (!APP_URL || !DATABASE_ADMIN_URL) {
    throw new Error("Defina APP_URL e DATABASE_ADMIN_URL (veja .env.example).");
  }
  const [slug = "", name = "", ownerEmail = ""] = process.argv.slice(2);
  if (!ownerEmail) {
    throw new Error('Uso: npm run business:create -- <endereço> "<nome>" <e-mail do dono>');
  }

  const prisma = createPrismaClient(DATABASE_ADMIN_URL);
  try {
    const token = await createBusiness(prisma, { slug, name, ownerEmail });
    console.log(`Mande este link só ao dono: quem o abrir entra no lugar dele.
Ele serve uma vez e vence em ${INVITE_DAYS} dias.

  ${inviteUrl(APP_URL, token)}
`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
