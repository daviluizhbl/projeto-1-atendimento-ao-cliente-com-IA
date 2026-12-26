import * as z from "zod/mini";
import { VERSION_HEADER } from "@/lib/app-version";
import { reportSessionChanged, screenMember, SESSION_CHANGED, VISIT_OVER } from "./session";
import { noteVersion } from "./version";

const TIMEOUT_MS = 20_000;

const OFFLINE = "Não conseguimos conectar. Confira sua internet e tente de novo.";
const SERVER_DOWN = "Algo deu errado do nosso lado. Tente de novo.";

/** Por que o pedido não deu certo, pronto para a tela. */
export interface Failure {
  /** Estável: a tela decide por ele. `offline` e `server_down` nascem aqui. */
  code: string;
  message: string;
  /** A primeira mensagem de cada campo recusado. */
  fields: Partial<Record<string, string>>;
  /** O erro inteiro, para quem precisa de mais, como os horários alternativos. */
  details: unknown;
  /** Algo mudou desde que a página foi aberta: o que está na tela já não vale. */
  isConflict: boolean;
}

export type Answer<Data> = { data: Data; failure?: never } | { data?: never; failure: Failure };

export interface ApiRequest {
  /** `PATCH` leva só o que mudou em um cadastro; `PUT`, uma lista ou um valor inteiro. */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  body?: unknown;
  /** A mesma ao tentar de novo o mesmo pedido: o servidor não o atende duas vezes. */
  key?: string;
  signal?: AbortSignal;
}

interface ApiQuestion<Data> extends ApiRequest {
  /** O formato esperado da resposta. */
  schema: z.ZodMiniType<Data>;
}

const errorBody = z.object({
  error: z.looseObject({
    code: z.string(),
    message: z.string(),
    fields: z.optional(z.record(z.string(), z.array(z.string()))),
  }),
});

/** Fala com a API do próprio sistema. Nunca lança: o que deu errado volta em `failure`. */
export function callApi(request: ApiRequest): Promise<Answer<null>>;
export function callApi<Data>(request: ApiQuestion<Data>): Promise<Answer<Data>>;
export async function callApi<Data>({
  method = "GET",
  url,
  body,
  key,
  signal,
  schema,
}: ApiRequest & { schema?: z.ZodMiniType<Data> }): Promise<Answer<Data | null>> {
  const member = screenMember();
  const limit = limitTo(TIMEOUT_MS, signal);
  let response: Response;
  let content: unknown;
  try {
    response = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(key !== undefined && { "idempotency-key": key }),
        ...(member !== null && { "x-member-id": member }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: limit.signal,
    });
    noteVersion(response.headers.get(VERSION_HEADER));
    content = await readJson(response);
  } catch {
    return { failure: local("offline", OFFLINE) };
  } finally {
    limit.release();
  }
  if (!response.ok) {
    const failure = describeFailure(response, content);
    if (failure.code === SESSION_CHANGED) reportSessionChanged();
    return { failure };
  }
  if (!schema) return { data: null };
  const parsed = schema.safeParse(content);
  return parsed.success ? { data: parsed.data } : { failure: local("server_down", SERVER_DOWN) };
}

/**
 * Desiste depois do prazo, ou antes, se quem pediu desistir. `AbortSignal.any` faria isto em uma
 * linha, mas falta em navegadores que o Next ainda atende, como o do iPhone que parou no iOS 16.
 */
function limitTo(ms: number, signal: AbortSignal | undefined) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, ms);
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort);
  const release = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  };
  return { signal: controller.signal, release };
}

/** Um proxy no caminho pode responder HTML: nesse caso só sabemos que falhou. */
async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function describeFailure(response: Response, content: unknown): Failure {
  const parsed = errorBody.safeParse(content);
  if (!parsed.success) return local("server_down", SERVER_DOWN);
  const { code, message, fields = {}, ...details } = parsed.data.error;
  return {
    code,
    message: (response.status === 429 && waitMessage(response)) || message,
    fields: Object.fromEntries(
      Object.entries(fields).flatMap(([name, [problem]]) => (problem ? [[name, problem]] : [])),
    ),
    details,
    isConflict: response.status === 409 || code === VISIT_OVER,
  };
}

/** Troca o "alguns minutos" do servidor pelo tempo que falta de verdade. */
function waitMessage(response: Response): string | null {
  const seconds = Number(response.headers.get("retry-after"));
  if (!(seconds > 0)) return null;
  const wait = new Intl.RelativeTimeFormat("pt-BR").format(Math.ceil(seconds / 60), "minute");
  return `Muitas tentativas. Tente de novo ${wait}.`;
}

const local = (code: string, message: string): Failure => ({
  code,
  message,
  fields: {},
  details: null,
  isConflict: false,
});
