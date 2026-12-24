import { codeBody, confirmCode } from "@/server/modules/public-page/phone-verification";
import { publicRoute } from "@/server/modules/public-page/public-route";
import { visitorCookie } from "@/server/modules/public-page/visitor";
import { idParams } from "@/server/modules/scheduling/input";

export const POST = publicRoute(
  { params: idParams, body: codeBody },
  async ({ business, params, body }) => {
    const token = await confirmCode(business, params.id, body.code);
    return new Response(null, {
      status: 204,
      headers: { "set-cookie": visitorCookie(business, token) },
    });
  },
);
