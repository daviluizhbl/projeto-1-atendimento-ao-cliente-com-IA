import { protectedRoute } from "@/server/modules/auth/protected-route";
import { requireAgenda } from "@/server/modules/scheduling/access";
import { getAppointment } from "@/server/modules/scheduling/appointment-details";
import { idParams } from "@/server/platform/http/fields";

/** O telefone só vai para quem cuida do cadastro de clientes. */
export const GET = protectedRoute(
  { permission: "schedule.read.own", params: idParams },
  async ({ principal, params }) => {
    const { customer, ...appointment } = await getAppointment({
      tenantId: principal.tenantId,
      appointmentId: params.id,
      authorize: ({ professionalId }) => requireAgenda(principal, "read", professionalId),
    });
    const phone = principal.permissions.has("customers.manage") ? customer.phone : null;
    return Response.json({ appointment: { ...appointment, customer: { ...customer, phone } } });
  },
);
