import pino, { type DestinationStream, type Logger } from "pino";
import { getEnv } from "../config/env";
import { currentRequestContext } from "../request-context";
import { singleton } from "../singleton";

/**
 * Rede de proteção, não licença: a regra é registrar só IDs. Se um destes campos
 * escapar para o log, no primeiro ou no segundo nível, sai censurado.
 */
const SENSITIVE_KEYS = [
  "password",
  "passwordHash",
  "token",
  "tokenHash",
  "secret",
  "apiKey",
  "authorization",
  "cookie",
  "email",
  "phone",
  "name",
  "customerPhone",
  "customerName",
  "whatsappUserId",
  "reason",
  "label",
  "body",
  "draft_reply",
];

interface LoggableError {
  type: string;
  message: string;
  stack?: string;
  code?: unknown;
  cause?: LoggableError;
}

/**
 * Só tipo, mensagem, código e pilha. O serializador padrão copiaria todas as
 * propriedades, e as do Prisma trazem valores da linha (ex.: o telefone duplicado).
 */
export function serializeError(error: unknown): LoggableError | undefined {
  if (!(error instanceof Error)) return undefined;
  return {
    type: error.name,
    message: error.message,
    stack: error.stack,
    code: "code" in error ? error.code : undefined,
    cause: serializeError(error.cause),
  };
}

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      mixin: () => ({ ...currentRequestContext() }),
      redact: {
        paths: SENSITIVE_KEYS.flatMap((key) => [key, `*.${key}`]),
        censor: "[censurado]",
      },
      serializers: { err: serializeError },
    },
    destination,
  );
}

export const getLogger = (): Logger => singleton("logger", () => createLogger(getEnv().LOG_LEVEL));
