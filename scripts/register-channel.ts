import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { phoneSchema } from "@/server/modules/customers/phone";
import { createPrismaClient } from "@/server/platform/db/connection";

const channelSchema = z.object({
  slug: z.string("Informe o endereço (slug) do negócio."),
  externalId: z
    .string("Informe o ID do número na Meta.")
    .regex(/^[0-9]{6,30}$/, "O ID do número (phone_number_id) só tem algarismos."),
  displayPhone: phoneSchema,
});

export type NewChannel = z.input<typeof channelSchema>;

/**
 * Liga um número de WhatsApp a um negócio. É ação da plataforma, com o dono do banco: se fosse
 * no painel, quem registrasse o número de outro leria as conversas dele.
 */
export async function registerChannel(prisma: PrismaClient, input: NewChannel): Promise<void> {
  const { success, data, error } = channelSchema.safeParse(input);
  if (!success) throw new Error(z.prettifyError(error));
  const { slug, externalId, displayPhone } = data;

  await prisma.$transaction(async (db) => {
    const tenant = await db.tenant.findUnique({ where: { slug }, select: { id: true } });
    if (!tenant) throw new Error(`Não há negócio com o endereço "${slug}".`);

    const number = { provider: "whatsapp_cloud" as const, externalId };
    const channel = await db.messagingChannel.upsert({
      where: { provider_externalId: number },
      create: { ...number, displayPhone, tenantId: tenant.id },
      update: { displayPhone, active: true },
    });
    // O erro desfaz a transação: o número continua como estava, com o dono dele.
    if (channel.tenantId !== tenant.id) throw new Error("Este número já é de outro negócio.");

    // Lembretes e avisos saem por um número só: o novo entra no lugar do que havia.
    await db.messagingChannel.updateMany({
      where: { tenantId: tenant.id, id: { not: channel.id } },
      data: { active: false },
    });
  });
}

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error("Defina DATABASE_ADMIN_URL (veja .env.example).");
  const [slug = "", externalId = "", displayPhone = ""] = process.argv.slice(2);
  if (!displayPhone) {
    throw new Error("Uso: npm run channel:register -- <slug> <phone_number_id> <telefone>");
  }

  const prisma = createPrismaClient(url);
  try {
    await registerChannel(prisma, { slug, externalId, displayPhone });
  } finally {
    await prisma.$disconnect();
  }
  console.log(`Número ligado a "${slug}". Os outros números dele foram desligados.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
