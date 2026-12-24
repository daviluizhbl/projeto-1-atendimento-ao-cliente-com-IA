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
    const known = await db.customer.findUnique({
      where: { tenantId_id: { tenantId, id: choice.id }, anonymizedAt: null },
      select: { id: true },
    });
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
  const customer = await db.customer.findUniqueOrThrow({
    where: { tenantId_phone: { tenantId, phone } },
    select: { id: true, name: true },
  });
  // Quem já tem nome fica com ele: a equipe pode tê-lo corrigido.
  if (customer.name === null && name) {
    await db.customer.update({
      where: { tenantId_id: { tenantId, id: customer.id } },
      data: { name },
    });
  }
  return customer.id;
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
