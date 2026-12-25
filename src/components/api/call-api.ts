import * as z from "zod/mini";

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
  method?: "GET" | "POST" | "PUT" | "DELETE";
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
  let response: Response;
  let content: unknown;
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    response = await fetch(url, {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(key !== undefined && { "idempotency-key": key }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    content = await readJson(response);
  } catch {
    return { failure: local("offline", OFFLINE) };
  }
  if (!response.ok) return { failure: describeFailure(response, content) };
  if (!schema) return { data: null };
  const parsed = schema.safeParse(content);
  return parsed.success ? { data: parsed.data } : { failure: local("server_down", SERVER_DOWN) };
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
    isConflict: response.status === 409,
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
