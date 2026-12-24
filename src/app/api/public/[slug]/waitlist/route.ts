import { visitorRoute } from "@/server/modules/public-page/public-route";
import { actorOf } from "@/server/modules/public-page/visitor";
import { customerWaitBody } from "@/server/modules/scheduling/input";
import { joinWaitlist } from "@/server/modules/scheduling/waitlist/join";
import { listWaitlist } from "@/server/modules/scheduling/waitlist/list-waitlist";
import { requestKey } from "@/server/platform/idempotency";

/** As esperas de quem está vendo, com a oferta que ainda dá para responder. */
export const GET = visitorRoute({}, async ({ business, visitor: { customerId } }) => {
  const entries = customerId ? await listWaitlist(business.tenantId, { customerId }) : [];
  // O nome do cadastro fica de fora: um número de telefone pode ter mudado de dono.
  return Response.json({ entries: entries.map((entry) => ({ ...entry, customer: undefined })) });
});

export const POST = visitorRoute(
  { body: customerWaitBody },
  async ({ business, visitor, request, body: { customerName, ...wait } }) => {
    const id = await joinWaitlist(
      {
        ...wait,
        tenantId: business.tenantId,
        customer: { name: customerName, phone: visitor.phone },
        actor: actorOf(visitor),
      },
      requestKey(request, "waitlist.join", visitor.verificationId),
    );
    return Response.json({ id }, { status: 201 });
  },
);
