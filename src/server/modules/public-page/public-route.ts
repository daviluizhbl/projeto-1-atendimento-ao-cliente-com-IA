import { z } from "zod";
import { NotFoundError } from "@/server/platform/errors";
import { countUse } from "@/server/platform/http/rate-limit";
import {
  guardedRoute,
  type Arrival,
  type RouteHandler,
  type RouteInput,
  type RouteSchemas,
} from "@/server/platform/http/route";
import { PhoneVerificationRequiredError } from "./errors";
import { findPublicBusiness, type PublicBusiness } from "./public-business";
import { findVisitor, type Visitor } from "./visitor";

/** Folgados para uma pessoa, inclusive várias atrás do mesmo endereço de operadora. */
export const PUBLIC_READS = { name: "public:read", points: 300, seconds: 60 };
export const PUBLIC_WRITES = { name: "public:write", points: 60, seconds: 15 * 60 };

// O mesmo formato do CHECK em tenants. O slug também entra no nome do cookie.
const slugParams = z.object({
  slug: z
    .string()
    .max(60)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
});

interface PublicInput<Params, Query, Body> extends RouteInput<Params, Query, Body> {
  business: PublicBusiness;
}

interface VisitorInput<Params, Query, Body> extends PublicInput<Params, Query, Body> {
  visitor: Visitor;
}

/** Rota do link público, aberta a qualquer visitante. O negócio sai do slug no endereço. */
export const publicRoute = <Params = undefined, Query = undefined, Body = undefined>(
  schemas: RouteSchemas<Params, Query, Body>,
  handler: (input: PublicInput<Params, Query, Body>) => Promise<Response>,
): RouteHandler =>
  guardedRoute(enter, schemas, (input, business) => handler({ ...input, business }));

/** Rota do link público para quem já confirmou o telefone. */
export const visitorRoute = <Params = undefined, Query = undefined, Body = undefined>(
  schemas: RouteSchemas<Params, Query, Body>,
  handler: (input: VisitorInput<Params, Query, Body>) => Promise<Response>,
): RouteHandler =>
  guardedRoute(
    async (arrival) => {
      const business = await enter(arrival);
      const visitor = await findVisitor(business, arrival.request.headers);
      if (!visitor) throw new PhoneVerificationRequiredError();
      return { business, visitor };
    },
    schemas,
    (input, caller) => handler({ ...input, ...caller }),
  );

async function enter({ request, clientIp, params }: Arrival): Promise<PublicBusiness> {
  await countUse(request.method === "GET" ? PUBLIC_READS : PUBLIC_WRITES, clientIp);
  const { data } = slugParams.safeParse(params);
  const business = data ? await findPublicBusiness(data.slug) : null;
  if (!business) throw new NotFoundError("Não encontramos este estabelecimento.");
  return business;
}
