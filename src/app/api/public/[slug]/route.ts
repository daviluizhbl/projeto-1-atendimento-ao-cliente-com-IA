import { describeCatalog } from "@/server/modules/catalog/public-catalog";
import { publicRoute } from "@/server/modules/public-page/public-route";

/** O negócio e os serviços que dá para marcar pelo link. */
export const GET = publicRoute({}, async ({ business }) =>
  Response.json(await describeCatalog(business.tenantId)),
);
