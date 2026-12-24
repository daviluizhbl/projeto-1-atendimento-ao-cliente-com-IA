import { localDatesRange } from "@/lib/time";
import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { reachableAgenda, requireAgenda } from "@/server/modules/scheduling/access";
import { agendaQuery, timeBlockBody } from "@/server/modules/scheduling/input";
import { createTimeBlock, listTimeBlocks } from "@/server/modules/scheduling/time-blocks";
import { requestKey } from "@/server/platform/idempotency";

export const GET = protectedRoute(
  { permission: "schedule.read.own", query: agendaQuery },
  async ({ principal, query: { from, to, professionalId } }) => {
    const { tenantId, tenant } = principal;
    const blocks = await listTimeBlocks(
      tenantId,
      localDatesRange(from, to, tenant.timezone),
      reachableAgenda(principal, "read", professionalId),
    );
    return Response.json({ blocks });
  },
);

/** Devolve também os agendamentos que ficaram dentro do bloqueio: eles continuam valendo. */
export const POST = protectedRoute(
  { permission: "schedule.write.own", body: timeBlockBody },
  async ({ principal, request, body }) => {
    const { tenantId, membershipId } = principal;
    requireAgenda(principal, "write", body.professionalId);
    const created = await createTimeBlock(
      { ...body, tenantId, actor: actorOf(principal) },
      requestKey(request, "time_block.create", membershipId),
    );
    return Response.json(created, { status: 201 });
  },
);
