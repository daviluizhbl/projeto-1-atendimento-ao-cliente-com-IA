import type { PromptContext } from "./prompts";

export interface InterpretRequest {
  model: string;
  /** As instruções fixas. */
  system: string;
  /** Os dados do negócio e da conversa. Vão em JSON, separados das instruções. */
  context: PromptContext;
}

export interface RawInterpretation {
  /** Cru: conferir é trabalho de quem chama, para nenhum adapter "ajeitar" a saída. */
  text: string | null;
  /** Por que não há texto, ex.: refusal ou max_tokens. */
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
}

/** Quem lê a mensagem do cliente. Não recebe ferramenta nenhuma: só devolve texto. */
export interface AiProvider {
  readonly name: "anthropic" | "openai" | "fake";
  /** Precisa desistir quando `signal` abortar. */
  interpret(request: InterpretRequest, signal: AbortSignal): Promise<RawInterpretation>;
}

/** O provedor não respondeu. Só o código: a mensagem dele pode repetir o que mandamos. */
export class AiProviderError extends Error {
  override readonly name = "AiProviderError";
  readonly code: string;
  /** Pode dar certo agora mesmo. Chave ou modelo errado, não. */
  readonly isTemporary: boolean;

  /** Sem `status`, a conexão nem se completou. */
  constructor(status: number | undefined) {
    const code = status ? `http_${status}` : "connection";
    super(`O provedor de IA não respondeu (${code}).`);
    this.code = code;
    this.isTemporary = !status || status >= 500 || [408, 409, 429].includes(status);
  }
}
