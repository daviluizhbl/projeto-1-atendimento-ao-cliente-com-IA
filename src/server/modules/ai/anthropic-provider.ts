import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { interpretationSchema } from "./output";
import { AiProviderError, type AiProvider } from "./provider";

/** Cabe com folga o JSON e o que o modelo pensa antes de escrevê-lo. */
const MAX_TOKENS = 4_096;

const { type, schema } = zodOutputFormat(interpretationSchema);

export function createAnthropicProvider(apiKey: string, baseURL?: string): AiProvider {
  // Quem decide se e quando tentar de novo é o interpreter.
  const client = new Anthropic({ apiKey, baseURL, maxRetries: 0 });
  return {
    name: "anthropic",

    async interpret({ model, system, context }, signal) {
      const response = await client.messages
        .create(
          {
            model,
            max_tokens: MAX_TOKENS,
            system,
            messages: [{ role: "user", content: JSON.stringify(context) }],
            // Classificar uma mensagem curta não pede mais esforço, e o cliente está esperando.
            output_config: { effort: "low", format: { type, schema } },
          },
          { signal },
        )
        .catch((error: unknown) => {
          throw error instanceof Anthropic.APIError ? new AiProviderError(error.status) : error;
        });
      const { content, stop_reason: stopReason, usage } = response;
      const answer = content.findLast((block) => block.type === "text");
      // Parou por outro motivo: o que houver de texto está pela metade ou fora do schema.
      const isComplete = stopReason === "end_turn" && answer !== undefined;
      return {
        text: isComplete ? answer.text : null,
        stopReason: isComplete ? null : (stopReason ?? "unknown"),
        inputTokens: usage.input_tokens,
        outputTokens: usage.output_tokens,
      };
    },
  };
}
