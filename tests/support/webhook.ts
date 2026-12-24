import { POST } from "@/app/api/webhooks/whatsapp/route";
import { signatureOf } from "@/server/modules/messaging/whatsapp/signature";
import { uniqueIp } from "./http";

interface Options {
  ip?: string;
  /** Sem valor, a que a Meta calcularia. Nulo: nenhuma. */
  signature?: string | null;
}

/** Entrega um aviso ao webhook, assinado como a Meta assina. */
export async function deliver(notification: unknown, options: Options = {}) {
  const body = Buffer.from(
    typeof notification === "string" ? notification : JSON.stringify(notification),
  );
  const { ip = uniqueIp(), signature = signatureOf(body, process.env.WHATSAPP_APP_SECRET ?? "") } =
    options;
  const response = await POST(
    new Request("http://localhost:3000/api/webhooks/whatsapp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
        ...(signature !== null && { "x-hub-signature-256": signature }),
      },
      body,
    }),
  );
  return { status: response.status, headers: response.headers, body: await response.json() };
}
