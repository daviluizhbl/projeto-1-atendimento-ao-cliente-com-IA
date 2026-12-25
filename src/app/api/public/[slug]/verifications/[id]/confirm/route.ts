import { codeBody, confirmCode } from "@/server/modules/public-page/phone-verification";
import { publicRoute } from "@/server/modules/public-page/public-route";
import { visitorCookie } from "@/server/modules/public-page/visitor";
import { idParams } from "@/server/platform/http/fields";
import { requestKey } from "@/server/platform/idempotency";

export const POST = publicRoute(
  { params: idParams, body: codeBody },
  async ({ business, request, params: { id }, body: { code } }) => {
    const key = requestKey(request, "phone_verification.confirm", id);
    const token = await confirmCode(business, { id, code }, key);
    return new Response(null, {
      status: 204,
      headers: { "set-cookie": visitorCookie(business, token) },
    });
  },
);
