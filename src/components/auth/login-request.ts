import * as z from "zod/mini";

const TIMEOUT_MS = 20_000;

const OFFLINE = "Não conseguimos conectar. Confira sua internet e tente de novo.";
const SERVER_DOWN = "Algo deu errado do nosso lado. Tente de novo.";

/** Por que não entrou, separado por onde a mensagem aparece. */
export interface LoginFailure {
  email?: string;
  password?: string;
  /** Do formulário inteiro: não há campo para corrigir. */
  form?: string;
}

const messages = z.optional(z.array(z.string()));
const errorBody = z.object({
  error: z.object({
    message: z.string(),
    fields: z.optional(z.object({ email: messages, password: messages })),
  }),
});

/** Tenta entrar. `null` é sucesso: o cookie da sessão já está gravado. */
export async function requestLogin(credentials: {
  email: string;
  password: string;
}): Promise<LoginFailure | null> {
  let response: Response;
  try {
    response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(credentials),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { form: OFFLINE };
  }
  return response.ok ? null : describeFailure(response);
}

async function describeFailure(response: Response): Promise<LoginFailure> {
  // Um proxy no caminho pode responder HTML: nesse caso só sabemos que falhou.
  const body = errorBody.safeParse(await response.json().catch(() => null));
  if (!body.success) return { form: SERVER_DOWN };

  const { message, fields } = body.data.error;
  if (fields?.email || fields?.password) {
    return { email: fields.email?.[0], password: fields.password?.[0] };
  }
  // Junto da senha porque é ela que a pessoa redigita, qualquer que seja o campo errado.
  if (response.status === 401) return { password: message };
  if (response.status === 429) return { form: waitMessage(response) ?? message };
  return { form: message };
}

/** Troca o "alguns minutos" do servidor pelo tempo que falta de verdade. */
function waitMessage(response: Response): string | null {
  const seconds = Number(response.headers.get("retry-after"));
  if (!(seconds > 0)) return null;
  const wait = new Intl.RelativeTimeFormat("pt-BR").format(Math.ceil(seconds / 60), "minute");
  return `Muitas tentativas. Tente de novo ${wait}.`;
}
