import { z } from "zod";
import { plain } from "@/lib/plain-text";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import {
  AGENDA_ITEM,
  toAgendaItem,
  type AgendaItem,
} from "@/server/modules/scheduling/agenda-item";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { refuseDuplicate } from "@/server/platform/db/errors";
import { NotFoundError, ValidationError } from "@/server/platform/errors";
import { optional, text } from "@/server/platform/http/fields";
import { optIn, optOut } from "./opt-out";
import { phoneSchema } from "./phone";

// Os clientes do negócio, para a equipe procurar, conferir e corrigir.

const PAGE = 30;
const HISTORY = 30;

export const directoryQuery = z.strictObject({
  /** Parte do nome ou do telefone. */
  search: z.string().trim().max(120, "Use até 120 caracteres.").default(""),
  page: z.coerce.number("Página inválida.").int().min(1).max(1_000).default(1),
});

/** Só o que mudou: uma tela aberta há tempo não desfaz o que outra salvou. */
export const customerChanges = z
  .strictObject({ name: optional(text(120)), phone: optional(phoneSchema) })
  .partial();

export const noticesBody = z.strictObject({ wantsNotices: z.boolean() });

export interface CustomerSummary {
  id: string;
  name: string | null;
  phone: string | null;
  /** Falso para quem pediu PARAR: não recebe lembrete nem oferta de vaga. */
  wantsNotices: boolean;
}

export interface CustomerDetails extends CustomerSummary {
  /** Pelo telefone ou só pelo WhatsApp de quem não mostra o número. */
  canBeReached: boolean;
  createdAt: Date;
  /** Os mais recentes, dos dois lados de hoje. */
  appointments: AgendaItem[];
  /** A conversa aberta mais recente. */
  conversationId: string | null;
}

const MIN_PHONE_DIGITS = 3;

/**
 * Em ordem de nome; sem nome, no fim. "natalia" também acha "Natália", e "D'Ávila" se procura
 * como está escrito, com espaço ou sem nada no lugar do apóstrofo.
 */
export async function searchCustomers(
  tenantId: string,
  { search, page }: z.infer<typeof directoryQuery>,
): Promise<{ customers: CustomerSummary[]; hasMore: boolean }> {
  // Sobram só letras, números e espaço: nada que o LIKE entenda como curinga.
  const words = plain(search).replace(/[^\p{L}\p{N} ]/gu, "");
  const byName = words === "" ? null : `%${words}%`;
  const digits = search.replace(/\D/g, "");
  const byPhone = digits.length >= MIN_PHONE_DIGITS ? `%${digits}%` : null;
  const found = await withTenant(
    tenantId,
    (db) => db.$queryRaw<CustomerSummary[]>`
      SELECT id, name, phone, opted_out_at IS NULL AS "wantsNotices"
      FROM (
        SELECT *, lower(translate(
          name,
          'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
          'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn'
        )) AS plain_name
        FROM customers
        WHERE tenant_id = ${tenantId}::uuid AND anonymized_at IS NULL
      ) AS customer
      WHERE ${search === ""}::boolean
        OR regexp_replace(plain_name, '[[:space:][:punct:]’‘´]+', ' ', 'g') LIKE ${byName}
        OR regexp_replace(plain_name, '[[:punct:]’‘´]', '', 'g') LIKE ${byName}
        OR phone LIKE ${byPhone}
      ORDER BY plain_name NULLS LAST, id
      LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`,
  );
  return { customers: found.slice(0, PAGE), hasMore: found.length > PAGE };
}

export const getCustomer = (tenantId: string, id: string): Promise<CustomerDetails> =>
  withTenant(tenantId, (db) => readCustomer(db, tenantId, id));

export function updateCustomer(
  tenantId: string,
  id: string,
  changes: z.infer<typeof customerChanges>,
  actor: Actor,
): Promise<CustomerDetails> {
  const update = withTenant(tenantId, async (db) => {
    // Uma tela pode estar apagando o nome, e a outra, o telefone.
    await db.$executeRaw`
      SELECT 1 FROM customers
      WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
    const { name, phone } = { ...(await readCustomer(db, tenantId, id)), ...changes };
    if (name === null && phone === null) {
      throw new ValidationError({ name: ["Informe nome ou telefone."] });
    }
    const { count } = await db.customer.updateMany({
      where: { tenantId, id, anonymizedAt: null },
      data: changes,
    });
    if (count === 0) throw notFound();
    await recordAudit(db, tenantId, actor, {
      entityType: "customer",
      entityId: id,
      action: "updated",
    });
    return readCustomer(db, tenantId, id);
  });
  return refuseDuplicate("phone", "Outro cliente já tem este telefone.", update);
}

/** O mesmo que o cliente faz escrevendo PARAR ou RECEBER. */
export function setNotices(
  tenantId: string,
  customerId: string,
  wantsNotices: boolean,
  actor: Actor,
  now = new Date(),
): Promise<CustomerDetails> {
  return withTenant(tenantId, async (db) => {
    await readCustomer(db, tenantId, customerId);
    const customer = { tenantId, customerId };
    if (wantsNotices) await optIn(db, customer, actor);
    else await optOut(db, customer, now, actor);
    return readCustomer(db, tenantId, customerId);
  });
}

async function readCustomer(db: TenantDb, tenantId: string, id: string): Promise<CustomerDetails> {
  const customer = await db.customer.findFirst({
    // Quem foi juntado a outro cadastro deixa de existir para a equipe.
    where: { tenantId, id, anonymizedAt: null },
    select: {
      id: true,
      name: true,
      phone: true,
      whatsappUserId: true,
      optedOutAt: true,
      createdAt: true,
      appointments: {
        where: { status: { not: "rescheduled" } },
        orderBy: { startsAt: "desc" },
        take: HISTORY,
        select: AGENDA_ITEM,
      },
      conversations: {
        where: { status: { not: "closed" } },
        orderBy: { lastMessageAt: "desc" },
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!customer) throw notFound();
  const { whatsappUserId, optedOutAt, appointments, conversations, ...details } = customer;
  return {
    ...details,
    canBeReached: details.phone !== null || whatsappUserId !== null,
    wantsNotices: optedOutAt === null,
    appointments: appointments.map(toAgendaItem),
    conversationId: conversations[0]?.id ?? null,
  };
}

const notFound = () => new NotFoundError("Não encontramos este cliente.");
