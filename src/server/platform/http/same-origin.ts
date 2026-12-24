import { ForeignOriginError } from "../errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Defesa contra CSRF, além do cookie SameSite=Lax. Todo navegador envia Origin em POST;
 * quem não envia (curl, servidor) também não carrega o cookie da vítima.
 */
export function assertSameOrigin(request: Request, appUrl: string): void {
  if (SAFE_METHODS.has(request.method)) return;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(appUrl).origin) throw new ForeignOriginError();
}
