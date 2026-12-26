import type { z } from "zod";
import { recordAudit, type Actor } from "@/server/modules/audit/record-audit";
import { withTenant, type TenantDb } from "@/server/platform/db";
import { refuseDuplicate } from "@/server/platform/db/errors";
import { AppError, NotFoundError } from "@/server/platform/errors";
import { runOnce, type RequestKey } from "@/server/platform/idempotency";
import type { readyAnswerBody } from "./input";

export type ReadyAnswerInput = z.infer<typeof readyAnswerBody>;

export interface ReadyAnswer extends ReadyAnswerInput {
  id: string;
}

/** Todas são lidas a cada mensagem que chega. */
const MAX_ANSWERS = 50;

export class TooManyReadyAnswersError extends AppError {
  constructor() {
    super("too_many_ready_answers", 409, `Use até ${MAX_ANSWERS} respostas prontas.`);
  }
}

const FIELDS = { id: true, title: true, keywords: true, answer: true } as const;
const TAKEN = "Já existe uma resposta com este nome.";

export const listReadyAnswers = (tenantId: string): Promise<ReadyAnswer[]> =>
  withTenant(tenantId, (db) =>
    db.readyAnswer.findMany({ where: { tenantId }, orderBy: { title: "asc" }, select: FIELDS }),
  );

export function createReadyAnswer(
  tenantId: string,
  answer: ReadyAnswerInput,
  actor: Actor,
  key: RequestKey,
  now = new Date(),
): Promise<ReadyAnswer> {
  const creation = withTenant(tenantId, async (db) => {
    const id = await runOnce(db, { tenantId, ...key, request: answer }, now, async () => {
      const count = await db.readyAnswer.count({ where: { tenantId } });
      if (count >= MAX_ANSWERS) throw new TooManyReadyAnswersError();
      const created = await db.readyAnswer.create({
        data: { tenantId, ...answer },
        select: { id: true },
      });
      await audit(db, tenantId, actor, created.id, "created");
      return created.id;
    });
    return findReadyAnswer(db, tenantId, id);
  });
  return refuseDuplicate("title", TAKEN, creation);
}

/** O que não veio fica como está. */
export function updateReadyAnswer(
  tenantId: string,
  id: string,
  changes: Partial<ReadyAnswerInput>,
  actor: Actor,
): Promise<ReadyAnswer> {
  const update = withTenant(tenantId, async (db) => {
    await findReadyAnswer(db, tenantId, id);
    await db.readyAnswer.updateMany({ where: { tenantId, id }, data: changes });
    await audit(db, tenantId, actor, id, "updated");
    return findReadyAnswer(db, tenantId, id);
  });
  return refuseDuplicate("title", TAKEN, update);
}

export const deleteReadyAnswer = (tenantId: string, id: string, actor: Actor): Promise<void> =>
  withTenant(tenantId, async (db) => {
    await findReadyAnswer(db, tenantId, id);
    const { count } = await db.readyAnswer.deleteMany({ where: { tenantId, id } });
    if (count > 0) await audit(db, tenantId, actor, id, "deleted");
  });

/** O texto fica de fora da auditoria. */
const audit = (
  db: TenantDb,
  tenantId: string,
  actor: Actor,
  entityId: string,
  action: string,
): Promise<void> =>
  recordAudit(db, tenantId, actor, { entityType: "ready_answer", entityId, action });

async function findReadyAnswer(db: TenantDb, tenantId: string, id: string): Promise<ReadyAnswer> {
  const answer = await db.readyAnswer.findFirst({ where: { tenantId, id }, select: FIELDS });
  if (!answer) throw new NotFoundError("Não encontramos esta resposta.");
  return answer;
}
