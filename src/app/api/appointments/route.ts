import { localDatesRange } from "@/lib/time";
import { actorOf } from "@/server/modules/auth/principal";
import { protectedRoute } from "@/server/modules/auth/protected-route";
import { reachableAgenda } from "@/server/modules/scheduling/access";
import { bookAppointment } from "@/server/modules/scheduling/book";
import { agendaQuery, staffBookingBody } from "@/server/modules/scheduling/input";
import { listAppointments } from "@/server/modules/scheduling/list-appointments";
import { requestKey } from "@/server/platform/idempotency";

export const GET = protectedRoute(
  { permission: "schedule.read.own", query: agendaQuery },
  async ({ principal, query: { from, to, professionalId } }) => {
    const { tenantId, tenant } = principal;
    const appointments = await listAppointments(
      tenantId,
      localDatesRange(from, to, tenant.timezone),
      reachableAgenda(principal, "read", professionalId),
    );
    return Response.json({ appointments });
  },
);

export const POST = protectedRoute(
  { permission: "schedule.write.own", body: staffBookingBody },
  async ({ principal, request, body }) => {
    const { tenantId, membershipId } = principal;
    const professionalId = reachableAgenda(principal, "write", body.professionalId);
    const appointment = await bookAppointment(
      { ...body, tenantId, professionalId, actor: actorOf(principal), source: "panel" },
      requestKey(request, "appointment.book", membershipId),
    );
    return Response.json({ appointment }, { status: 201 });
  },
);
