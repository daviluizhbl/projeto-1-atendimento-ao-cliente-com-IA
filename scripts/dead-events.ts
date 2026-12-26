import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/server/platform/db/connection";

// O que a fila desistiu de processar, depois da última tentativa ou porque insistir não adianta.
// Fica de fora o que o próprio negócio já deixou para lá.

const STUCK = { status: "dead", dismissedAt: null } as const;

/** Do mais antigo ao mais novo. Só IDs e códigos: nada aqui diz quem é o cliente. */
export const listDeadEvents = (prisma: PrismaClient) =>
  prisma.outboxEvent.findMany({
    where: STUCK,
    orderBy: { sequence: "asc" },
    select: {
      id: true,
      type: true,
      lastError: true,
      createdAt: true,
      tenant: { select: { slug: true } },
    },
  });

/**
 * Devolve à fila, com todas as tentativas; sem IDs, tudo o que houver. Quem processa decide com
 * os dados de agora: um lembrete de ontem não sai. Diz quantos voltaram.
 */
export async function retryDeadEvents(prisma: PrismaClient, ids?: string[]): Promise<number> {
  const { count } = await prisma.outboxEvent.updateMany({
    where: { ...(ids && { id: { in: ids } }), ...STUCK },
    data: { status: "pending", attempts: 0, availableAt: new Date() },
  });
  return count;
}

async function main(): Promise<void> {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error("Defina DATABASE_ADMIN_URL (veja .env.example).");
  const ids = process.argv.slice(2);

  const prisma = createPrismaClient(url);
  try {
    if (ids.includes("--all")) {
      console.log(`Voltaram para a fila: ${await retryDeadEvents(prisma)}.`);
      return;
    }
    if (ids.length > 0) {
      console.log(`Voltaram para a fila: ${await retryDeadEvents(prisma, ids)} de ${ids.length}.`);
      return;
    }
    const events = await listDeadEvents(prisma);
    if (events.length === 0) console.log("Nada parado.");
    else console.table(events.map(({ tenant, ...event }) => ({ ...event, tenant: tenant.slug })));
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
