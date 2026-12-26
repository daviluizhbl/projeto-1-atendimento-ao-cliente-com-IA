import type { Contact } from "@/server/modules/messaging/provider";
import type { TenantDb } from "@/server/platform/db";
import { StaleLockError } from "@/server/platform/db/errors";
import { mergeCustomers } from "./merge-customers";

/**
 * O cliente que escreveu, cadastrado agora se for a primeira vez dele.
 *
 * A Meta manda o telefone, o ID da pessoa ou os dois. Quando os dois vêm juntos passam a ser
 * do mesmo cadastro, e quem já tinha chegado de cada jeito deixa de ser duas pessoas.
 */
export async function identifyContact(
  db: TenantDb,
  tenantId: string,
  { phone, whatsappUserId }: Contact,
  profileName: string | null,
  now: Date,
): Promise<string> {
  const findKnown = async () => {
    // Se outro aviso está juntando estes cadastros, espera. NO KEY: quem só está respondendo a
    // eles não precisa esperar por esta trava.
    const locked = await db.$queryRaw<unknown[]>`
      SELECT 1 FROM customers
      WHERE tenant_id = ${tenantId}::uuid
        AND (phone = ${phone} OR whatsapp_user_id = ${whatsappUserId})
      ORDER BY id FOR NO KEY UPDATE`;
    const known = await db.customer.findMany({
      where: {
        tenantId,
        OR: [...(phone ? [{ phone }] : []), ...(whatsappUserId ? [{ whatsappUserId }] : [])],
      },
      select: { id: true, name: true, phone: true, whatsappUserId: true },
    });
    // Um deles só virou desta pessoa durante a espera, e não está travado.
    if (known.length > locked.length) throw new StaleLockError();
    return {
      byPhone: known.find((customer) => phone !== null && customer.phone === phone),
      byUserId: known.find(
        (customer) => whatsappUserId !== null && customer.whatsappUserId === whatsappUserId,
      ),
    };
  };

  let { byPhone, byUserId } = await findKnown();
  if (!byPhone && !byUserId) {
    // Duas primeiras mensagens ao mesmo tempo chegam ao mesmo cadastro.
    await db.customer.createMany({
      data: { tenantId, name: profileName, phone, whatsappUserId },
      skipDuplicates: true,
    });
    ({ byPhone, byUserId } = await findKnown());
  }

  const customer = byPhone ?? byUserId;
  if (!customer) throw new Error("O contato não tem telefone nem ID do WhatsApp.");
  if (byUserId && byUserId.id !== customer.id) {
    // Os dois vão mudar: espera, na ordem de sempre, quem está mudando ou criando algo de um deles.
    await db.$executeRaw`
      SELECT 1 FROM customers
      WHERE tenant_id = ${tenantId}::uuid AND id IN (${byUserId.id}::uuid, ${customer.id}::uuid)
      ORDER BY id FOR UPDATE`;
    // Com outro telefone é outra pessoa, e só o ID mudou de dono.
    if (byUserId.phone === null) await mergeCustomers(db, tenantId, byUserId.id, customer.id, now);
    else await update(db, tenantId, byUserId.id, { whatsappUserId: null });
  }

  await update(db, tenantId, customer.id, {
    // Quem já tem nome fica com ele: a equipe pode tê-lo corrigido.
    ...(customer.name === null && profileName && { name: profileName }),
    // A resposta vai para o telefone de quem escreveu, não para um anterior.
    ...(phone && customer.phone !== phone && { phone }),
    ...(whatsappUserId && customer.whatsappUserId !== whatsappUserId && { whatsappUserId }),
  });
  return customer.id;
}

async function update(
  db: TenantDb,
  tenantId: string,
  id: string,
  data: { name?: string; phone?: string; whatsappUserId?: string | null },
): Promise<void> {
  if (Object.keys(data).length === 0) return;
  await db.customer.update({ where: { tenantId_id: { tenantId, id } }, data });
}
