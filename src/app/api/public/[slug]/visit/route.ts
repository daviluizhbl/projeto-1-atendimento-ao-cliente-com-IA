import { publicRoute } from "@/server/modules/public-page/public-route";
import { endVisit, expiredVisitorCookie } from "@/server/modules/public-page/visitor";

/** "Não é você?": encerra a visita, e quem pegar o aparelho começa do zero. */
export const DELETE = publicRoute({}, async ({ business, request }) => {
  await endVisit(business, request.headers);
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": expiredVisitorCookie(business) },
  });
});
