import { protectedRoute } from "@/server/modules/auth/protected-route";

export const GET = protectedRoute({ permission: null }, async ({ principal }) => {
  const { user, tenant, role, professionalId, permissions } = principal;
  return Response.json({
    user,
    tenant,
    role,
    professionalId,
    permissions: [...permissions].sort(),
  });
});
