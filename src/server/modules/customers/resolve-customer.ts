import type { TenantDb } from "@/server/platform/db";
import { NotFoundError } from "@/server/platform/errors";

/** Alguém já cadastrado, ou os dados de quem está chegando. Um dos dois dados basta. */
export type CustomerChoice = { id: string } | { name?: string; phone?: string };

/** O ID do cliente, cadastrado agora se for a primeira vez dele no negócio. */
export async function resolveCustomer(
  db: TenantDb,
  tenantId: string,
  choice: CustomerChoice,
): Promise<string> {
  if ("id" in choice) {
    // Se ele está virando outro cadastro neste instante, espera e lê o que ficou. NO KEY UPDATE
    // desde já: pedir mais força depois, para gravar um PARAR, travaria com quem o está juntando.
    const [known] = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM customers
      WHERE tenant_id = ${tenantId}::uuid AND id = ${choice.id}::uuid AND anonymized_at IS NULL
      FOR NO KEY UPDATE`;
    if (!known) throw new NotFoundError("Não encontramos este cliente.");
    return known.id;
  }

  const { name, phone } = choice;
  if (!phone) {
    const { id } = await db.customer.create({ data: { tenantId, name }, select: { id: true } });
    return id;
  }

  // Dois pedidos simultâneos do mesmo telefone chegam ao mesmo cadastro.
  await db.customer.createMany({ data: { tenantId, name, phone }, skipDuplicates: true });
  const [customer] = await db.$queryRaw<{ id: string; name: string | null }[]>`
    SELECT id, name FROM customers
    WHERE tenant_id = ${tenantId}::uuid AND phone = ${phone}
    FOR NO KEY UPDATE`;
  // Os dados dele acabaram de ser apagados: quem está marcando já é outro cadastro.
  if (!customer) return resolveCustomer(db, tenantId, choice);
  // Quem já tem nome fica com ele: a equipe pode tê-lo corrigido.
  if (customer.name === null && name) {
    await db.customer.update({
      where: { tenantId_id: { tenantId, id: customer.id } },
      data: { name },
    });
  }
  return customer.id;
}

/** Quem é, sem cadastrar ninguém: nulo para quem ainda não passou pelo negócio. */
export async function findCustomer(
  db: TenantDb,
  tenantId: string,
  choice: CustomerChoice,
): Promise<string | null> {
  if ("id" in choice) return choice.id;
  return choice.phone ? findCustomerByPhone(db, tenantId, choice.phone) : null;
}

/** O cliente deste telefone, se ele já passou pelo negócio. */
export async function findCustomerByPhone(
  db: TenantDb,
  tenantId: string,
  phone: string,
): Promise<string | null> {
  const customer = await db.customer.findUnique({
    where: { tenantId_phone: { tenantId, phone } },
    select: { id: true },
  });
  return customer?.id ?? null;
}
