import { z } from "zod";
import { getEnv } from "../config/env";
import { AppError, MalformedBodyError, RateLimitedError, ValidationError } from "../errors";
import type { FieldErrors } from "../errors";
import { getLogger } from "../logging/logger";
import { runInRequestContext } from "../request-context";
import { clientIp } from "./client-ip";
import { CORRELATION_HEADER, resolveCorrelationId } from "./correlation";
import { assertSameOrigin } from "./same-origin";

export interface RouteInput<Body> {
  request: Request;
  body: Body;
  clientIp: string;
}

export interface ErrorPayload {
  error: { code: string; message: string; correlationId: string; fields?: FieldErrors };
}

export type RouteHandler = (request: Request) => Promise<Response>;

/**
 * Molde de toda rota HTTP: correlation ID, origem, corpo validado, erro no mesmo formato
 * e nada em cache. As rotas ficam só com o que é delas.
 */
export function route<Body = undefined>(
  options: { body?: z.ZodType<Body> },
  handler: (input: RouteInput<Body>) => Promise<Response>,
): RouteHandler {
  return (request) => {
    // Fora do try de propósito: no build, o Next interrompe a pré-renderização lançando
    // daqui, e esse sinal não pode ser confundido com um erro da rota.
    const correlationId = resolveCorrelationId(request.headers);

    return runInRequestContext({ correlationId }, async () => {
      const response = await respond(request, options.body, handler, correlationId);
      response.headers.set(CORRELATION_HEADER, correlationId);
      response.headers.set("cache-control", "no-store");
      return response;
    });
  };
}

async function respond<Body>(
  request: Request,
  schema: z.ZodType<Body> | undefined,
  handler: (input: RouteInput<Body>) => Promise<Response>,
  correlationId: string,
): Promise<Response> {
  try {
    const env = getEnv();
    assertSameOrigin(request, env.APP_URL);
    return await handler({
      request,
      body: schema ? await readBody(request, schema) : (undefined as Body),
      clientIp: clientIp(request.headers, env.TRUSTED_PROXY_COUNT),
    });
  } catch (error) {
    return errorResponse(error, correlationId);
  }
}

export async function readBody<Body>(request: Request, schema: z.ZodType<Body>): Promise<Body> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new MalformedBodyError();
  }

  const result = schema.safeParse(raw);
  if (!result.success) throw new ValidationError(z.flattenError(result.error).fieldErrors);
  return result.data;
}

function errorResponse(error: unknown, correlationId: string): Response {
  if (!(error instanceof AppError)) {
    getLogger().error({ err: error }, "erro não tratado na rota");
    return Response.json(
      payload("internal_error", "Algo deu errado do nosso lado. Tente de novo.", correlationId),
      { status: 500 },
    );
  }

  getLogger().info({ code: error.code }, "requisição recusada");
  const fields = error instanceof ValidationError ? error.fields : undefined;
  const response = Response.json(payload(error.code, error.publicMessage, correlationId, fields), {
    status: error.httpStatus,
  });
  if (error instanceof RateLimitedError) {
    response.headers.set("retry-after", String(error.retryAfterSeconds));
  }
  return response;
}

const payload = (
  code: string,
  message: string,
  correlationId: string,
  fields?: FieldErrors,
): ErrorPayload => ({ error: { code, message, correlationId, fields } });
