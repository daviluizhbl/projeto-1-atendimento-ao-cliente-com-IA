import { z } from "zod";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_URL: z.url({
      protocol: /^https?$/,
      error: "informe o endereço público, ex.: https://app.exemplo.com",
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
  })
  .refine(
    ({ NODE_ENV, APP_URL }) => {
      // Roda mesmo quando o campo já foi recusado: endereço malformado não é assunto daqui.
      const url = URL.parse(APP_URL);
      if (NODE_ENV !== "production" || !url) return true;
      return url.protocol === "https:" || LOCAL_HOSTS.has(url.hostname);
    },
    // Sem https o cookie de sessão não pode ser Secure e viaja em texto aberto.
    { path: ["APP_URL"], error: "em produção precisa ser https" },
  );

export type Env = z.infer<typeof envSchema>;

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
