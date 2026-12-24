import { phoneBody, sendCode } from "@/server/modules/public-page/phone-verification";
import { publicRoute } from "@/server/modules/public-page/public-route";

/** Manda um código para confirmar o telefone. */
export const POST = publicRoute({ body: phoneBody }, async ({ business, body, clientIp }) =>
  Response.json(await sendCode(business, body.phone, clientIp), { status: 201 }),
);
