// O banco do simulador: feito do zero pelas migrations do AgendaIA, a cada mês simulado.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Client, escapeIdentifier } from "pg";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/server/platform/db/connection";
import { ensureAppRole } from "../../../scripts/ensure-app-role";
import { DATABASE, DATABASE_ADMIN_URL, DATABASE_URL, ROOT } from "./env.ts";
import type { Shop, Weekly } from "./shop.ts";

/** Conexão do dono do banco: monta o cenário e confere o resultado, sem passar pelo produto. */
export type Admin = PrismaClient;

export async function recreateDatabase(): Promise<Admin> {
  const maintenance = new URL(DATABASE_ADMIN_URL);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    // O usuário do app é do servidor inteiro: dois simuladores mexendo nele ao mesmo tempo colidem.
    await client.query("SELECT pg_advisory_lock(20270301)");
    await client.query(`DROP DATABASE IF EXISTS ${escapeIdentifier(DATABASE)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${escapeIdentifier(DATABASE)}`);
    // Fuso errado de propósito, como nos testes do produto: quem força UTC é a conexão dele.
    await client.query(
      `ALTER ROLE CURRENT_USER IN DATABASE ${escapeIdentifier(DATABASE)}
         SET timezone TO 'America/Sao_Paulo'`,
    );
    await promisify(execFile)("npx", ["prisma", "migrate", "deploy"], {
      cwd: ROOT,
      env: process.env,
    });
    await ensureAppRole({ DATABASE_URL, DATABASE_ADMIN_URL });
  } finally {
    await client.end();
  }
  return createPrismaClient(DATABASE_ADMIN_URL);
}

const weekly = ({ weekday, from, to }: Weekly) => ({ weekday, startMinute: from, endMinute: to });

/** Grava o negócio como ele ficaria depois do cadastro pelo painel. */
export async function saveShop(admin: Admin, shop: Shop): Promise<void> {
  const { id: tenantId, slug, name, address, payment, assistant } = shop;
  await admin.tenant.create({
    data: {
      id: tenantId,
      slug,
      name,
      address,
      paymentMethods: payment,
      timezone: "America/Sao_Paulo",
      settings: { create: {} },
      aiSettings: { create: { assistantName: assistant } },
      businessHours: { create: shop.hours.map(weekly) },
      closures: {
        create: shop.holidays.map(([date, holiday]) => ({
          date: new Date(date),
          kind: "holiday" as const,
          name: holiday,
        })),
      },
      reminderRules: {
        create: [{ minutesBefore: 1440, asksForConfirmation: true }, { minutesBefore: 120 }],
      },
      messagingChannels: {
        create: { id: shop.channelId, provider: "fake", externalId: shop.number },
      },
      readyAnswers: { create: shop.answers },
    },
  });
  await admin.service.createMany({
    data: shop.services.map((service) => ({
      id: service.id,
      tenantId,
      name: service.name,
      durationMinutes: service.minutes,
      priceCents: service.cents,
      bufferBeforeMinutes: service.before,
      bufferAfterMinutes: service.after,
      minAdvanceMinutes: service.notice,
      maxAdvanceDays: service.reach,
    })),
  });
  for (const professional of shop.team) {
    const mine = { tenantId, professionalId: professional.id };
    await admin.professional.create({
      data: { id: professional.id, tenantId, name: professional.name },
    });
    await admin.professionalShift.createMany({
      data: professional.shifts.map((shift) => ({ ...mine, ...weekly(shift) })),
    });
    await admin.professionalBreak.createMany({
      data: professional.breaks.map((pause) => ({ ...mine, ...weekly(pause), label: "Pausa" })),
    });
    await admin.professionalService.createMany({
      data: [...professional.does].map((serviceId) => ({ ...mine, serviceId })),
    });
  }
  for (const [index, { id, role }] of shop.members.entries()) {
    await admin.user.create({
      data: {
        email: `${slug}-${index + 1}@exemplo.test`,
        name: `Pessoa ${index + 1}`,
        // Ninguém entra com senha aqui: as ações da equipe chamam o módulo direto.
        passwordHash: "sem-senha",
        memberships: { create: { id, tenantId, role } },
      },
    });
  }
}
