import { protectedRoute } from "@/server/modules/auth/protected-route";
import { directoryQuery, searchCustomers } from "@/server/modules/customers/directory";

export const GET = protectedRoute(
  { permission: "customers.manage", query: directoryQuery },
  async ({ principal, query }) => Response.json(await searchCustomers(principal.tenantId, query)),
);
