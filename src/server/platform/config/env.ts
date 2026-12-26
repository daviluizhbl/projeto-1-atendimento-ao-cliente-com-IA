import { z } from "zod";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** No .env, deixar em branco é o mesmo que não definir. */
const blankable = <Schema extends z.ZodType>(schema: Schema) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema);

const secret = blankable(
  z.string().min(16, "curta demais: copie o valor inteiro do painel do provedor").optional(),
);

/** Dólares por milhão de tokens. */
const price = blankable(
  z.coerce.number("use um número, ex.: 3.50").min(0, "use um número, ex.: 3.50").optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z
      .url({
        protocol: /^https?$/,
        error: "informe o endereço público, ex.: https://app.exemplo.com",
      })
      // O site compara este texto com a origem que o navegador manda. Pega também o DOMAIN que
      // veio com https:// na frente: "https://https://app..." é um endereço válido, de outro site.
      .refine((url) => URL.parse(url)?.origin === url, {
        error:
          "só o endereço, em minúsculas e sem barra no fim. Em deploy/.env, DOMAIN vai sem https://",
      }),
    LOG_LEVEL: z
      .enum(["trace", "debug", "info", "warn", "error"], {
        error: "use trace, debug, info, warn ou error",
      })
      .default("info"),
    TRUSTED_PROXY_COUNT: z.coerce
      .number({ error: "use um número inteiro a partir de 1" })
      .int("use um número inteiro a partir de 1")
      .min(1, "use um número inteiro a partir de 1")
      .default(1),
    DATABASE_URL: z.url({
      protocol: /^postgres(ql)?$/,
      error: "use o formato postgresql://usuario:senha@host:5432/banco",
    }),
    REDIS_URL: z.url({ protocol: /^rediss?$/, error: "use o formato redis://host:6379" }),

    WHATSAPP_APP_SECRET: secret,
    WHATSAPP_VERIFY_TOKEN: secret,
    WHATSAPP_ACCESS_TOKEN: secret,
    WHATSAPP_API_VERSION: blankable(
      z
        .string()
        .regex(/^v\d+\.\d+$/, "use o formato v27.0")
        .default("v27.0"),
    ),

    /** Um provedor de verdade entra aqui e em modules/email/. */
    EMAIL_PROVIDER: blankable(z.enum(["off", "fake"], { error: "use off ou fake" }).default("off")),

    AI_PROVIDER: blankable(
      z
        .enum(["off", "fake", "anthropic", "openai"], {
          error: "use off, fake, anthropic ou openai",
        })
        .default("off"),
    ),
    AI_MODEL: blankable(z.string().optional()),
    /** Cada versão nova do prompt entra aqui e em modules/ai/prompts.ts. */
    AI_PROMPT_VERSION: blankable(z.enum(["v1"], { error: "use v1" }).default("v1")),
    AI_INPUT_PRICE_PER_MTOK: price,
    AI_OUTPUT_PRICE_PER_MTOK: price,
    ANTHROPIC_API_KEY: secret,
    OPENAI_API_KEY: secret,
  })
  // Sem https o cookie de sessão não pode ser Secure e viaja em texto aberto.
  .refine((env) => !isPublic(env) || URL.parse(env.APP_URL)?.protocol === "https:", {
    path: ["APP_URL"],
    error: "em produção precisa ser https",
  })
  // A tela diria que o convite foi enviado, e ele não teria saído.
  .refine((env) => !isPublic(env) || env.EMAIL_PROVIDER !== "fake", {
    path: ["EMAIL_PROVIDER"],
    error: "fake não envia nada: em produção, use off",
  })
  .refine((env) => !isPublic(env) || env.AI_PROVIDER !== "fake", {
    path: ["AI_PROVIDER"],
    error: "fake são regras de teste: em produção, use off, anthropic ou openai",
  })
  .refine((env) => !isRealAi(env) || env.AI_MODEL, {
    path: ["AI_MODEL"],
    error: "informe o modelo do provedor de IA escolhido",
  })
  .refine((env) => env.AI_PROVIDER !== "anthropic" || env.ANTHROPIC_API_KEY, {
    path: ["ANTHROPIC_API_KEY"],
    error: "obrigatória com AI_PROVIDER=anthropic",
  })
  .refine((env) => env.AI_PROVIDER !== "openai" || env.OPENAI_API_KEY, {
    path: ["OPENAI_API_KEY"],
    error: "obrigatória com AI_PROVIDER=openai",
  });

/** Aberto a clientes de verdade. O build de produção também roda em localhost, nos testes. */
function isPublic({ NODE_ENV, APP_URL }: { NODE_ENV: string; APP_URL: string }): boolean {
  // Roda mesmo quando o campo já foi recusado: endereço malformado não é assunto daqui.
  const url = URL.parse(APP_URL);
  return NODE_ENV === "production" && url !== null && !LOCAL_HOSTS.has(url.hostname);
}

const isRealAi = ({ AI_PROVIDER }: { AI_PROVIDER: string }): boolean =>
  AI_PROVIDER === "anthropic" || AI_PROVIDER === "openai";

export type Env = z.infer<typeof envSchema>;

/** Para o teste que confere se cada uma está explicada e chega aos dois processos. */
export const ENV_NAMES = Object.keys(envSchema.shape);

export class InvalidEnvError extends Error {
  override readonly name = "InvalidEnvError";
}

/** Valida o ambiente. O erro cita a variável e o que se espera, nunca o valor recebido. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    (issue) => `  - ${issue.path.join(".")}: ${issue.message}`,
  );
  throw new InvalidEnvError(
    `Variáveis de ambiente inválidas (veja .env.example):\n${problems.join("\n")}`,
  );
}

let cached: Env | undefined;

/** Lido sob demanda, para que o build não exija variáveis de produção. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/**
 * Para a partida do processo. O Next registra o erro lançado aqui, mas continua no ar
 * respondendo 500; encerrar deixa o problema visível para quem fez o deploy.
 */
export function exitIfEnvIsInvalid(): void {
  try {
    getEnv();
  } catch (error) {
    if (!(error instanceof InvalidEnvError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
