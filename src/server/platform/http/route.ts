import { z } from "zod";
import { APP_VERSION, VERSION_HEADER } from "@/lib/app-version";
import { getEnv } from "../config/env";
import {
  AppError,
  BodyTooLargeError,
  MalformedBodyError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from "../errors";
import { getLogger } from "../logging/logger";
import { runInRequestContext } from "../request-context";
import { clientIp } from "./client-ip";
import { CORRELATION_HEADER, resolveCorrelationId } from "./correlation";
import { assertSameOrigin } from "./same-origin";

// Folgado para qualquer formulário do painel. Quem precisar de mais lê o corpo por conta própria.
const MAX_BODY_BYTES = 100_000;

/** O que a rota espera receber. Nada chega ao handler sem passar por aqui. */
export interface RouteSchemas<Params, Query, Body> {
  /** Trechos variáveis do caminho. Fora do formato é 404: esse endereço não existe. */
  params?: z.ZodType<Params>;
  query?: z.ZodType<Query>;
  body?: z.ZodType<Body>;
}

/** O que se sabe de uma requisição antes de validar o que ela trouxe. */
export interface Arrival {
  request: Request;
  clientIp: string;
  params: unknown;
}

export interface RouteInput<Params, Query, Body> extends Arrival {
  params: Params;
  query: Query;
  body: Body;
}

export interface ErrorPayload {
  error: { code: string; message: string; correlationId: string } & Record<string, unknown>;
}

/** O segundo argumento é o que o Next passa às rotas com trecho variável. */
export type RouteHandler = (
  request: Request,
  context?: { params: Promise<unknown> },
) => Promise<Response>;

/** Rota aberta a qualquer um. */
export const route = <Params = undefined, Query = undefined, Body = undefined>(
  schemas: RouteSchemas<Params, Query, Body>,
  handler: (input: RouteInput<Params, Query, Body>) => Promise<Response>,
): RouteHandler => guardedRoute(async () => undefined, schemas, handler);

/**
 * Molde de toda rota HTTP: correlation ID, origem, quem pode entrar, dados validados, erro no
 * mesmo formato e nada em cache. As rotas ficam só com o que é delas.
 *
 * `admit` roda antes de ler os dados: quem é barrado não descobre nem o que a rota espera.
 */
export function guardedRoute<Caller, Params, Query, Body>(
  admit: (arrival: Arrival) => Promise<Caller>,
  schemas: RouteSchemas<Params, Query, Body>,
  handler: (input: RouteInput<Params, Query, Body>, caller: Caller) => Promise<Response>,
): RouteHandler {
  return (request, context) => {
    // Fora do try de propósito: no build, o Next interrompe a pré-renderização lançando
    // daqui, e esse sinal não pode ser confundido com um erro da rota.
    const correlationId = resolveCorrelationId(request.headers);

    const respond = async (): Promise<Response> => {
      const env = getEnv();
      assertSameOrigin(request, env.APP_URL);
      const arrival: Arrival = {
        request,
        clientIp: clientIp(request.headers, env.TRUSTED_PROXY_COUNT),
        params: await context?.params,
      };
      const caller = await admit(arrival);
      return handler({ ...arrival, ...(await readInput(arrival, schemas)) }, caller);
    };

    return runInRequestContext({ correlationId }, async () => {
      const response = await respond().catch((error: unknown) =>
        errorResponse(error, correlationId),
      );
      response.headers.set(CORRELATION_HEADER, correlationId);
      response.headers.set("cache-control", "no-store");
      if (APP_VERSION) response.headers.set(VERSION_HEADER, APP_VERSION);
      return response;
    });
  };
}

async function readInput<Params, Query, Body>(
  { request, params }: Arrival,
  schemas: RouteSchemas<Params, Query, Body>,
) {
  return {
    params: schemas.params ? readParams(schemas.params, params) : (undefined as Params),
    query: schemas.query
      ? validate(schemas.query, Object.fromEntries(new URL(request.url).searchParams))
      : (undefined as Query),
    body: schemas.body
      ? validate(schemas.body, parseJson(await readText(request)))
      : (undefined as Body),
  };
}

function readParams<Params>(schema: z.ZodType<Params>, params: unknown): Params {
  const result = schema.safeParse(params);
  if (!result.success) throw new NotFoundError();
  return result.data;
}

function validate<Data>(schema: z.ZodType<Data>, received: unknown): Data {
  const result = schema.safeParse(received);
  if (!result.success) throw new ValidationError(z.flattenError(result.error).fieldErrors);
  return result.data;
}

const readText = async (request: Request): Promise<string> =>
  new TextDecoder().decode(await readLimitedBody(request, MAX_BODY_BYTES));

/** Para de ler no limite: um corpo gigante não pode ocupar a memória do processo. */
export async function readLimitedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new BodyTooLargeError();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new MalformedBodyError();
  }
}

function errorResponse(error: unknown, correlationId: string): Response {
  if (!(error instanceof AppError)) {
    getLogger().error({ err: error }, "erro não tratado na rota");
    return Response.json(
      payload("internal_error", "Algo deu errado do nosso lado. Tente de novo.", correlationId),
      { status: 500 },
    );
  }

  // Previsto, mas do nosso lado: alguém precisa ver a causa.
  if (error.httpStatus >= 500) getLogger().error({ err: error }, "requisição não atendida");
  else getLogger().info({ code: error.code }, "requisição recusada");

  const response = Response.json(
    payload(error.code, error.publicMessage, correlationId, error.details),
    { status: error.httpStatus },
  );
  if (error instanceof RateLimitedError) {
    response.headers.set("retry-after", String(error.retryAfterSeconds));
  }
  return response;
}

const payload = (
  code: string,
  message: string,
  correlationId: string,
  details: object = {},
): ErrorPayload => ({ error: { ...details, code, message, correlationId } });
