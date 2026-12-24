import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { interpretationSchema } from "./output";
import { AiProviderError, type AiProvider } from "./provider";

/** Cabe com folga o JSON e o que o modelo pensa antes de escrevê-lo. */
const MAX_TOKENS = 4_096;

const { type, name, strict, schema } = zodTextFormat(interpretationSchema, "interpretation");

export function createOpenAiProvider(apiKey: string, baseURL?: string): AiProvider {
  // Quem decide se e quando tentar de novo é o interpreter.
  const client = new OpenAI({ apiKey, baseURL, maxRetries: 0 });
  return {
    name: "openai",

    async interpret({ model, system, context }, signal) {
      const response = await client.responses
        .create(
          {
            model,
            instructions: system,
            input: JSON.stringify(context),
            max_output_tokens: MAX_TOKENS,
            text: { format: { type, name, strict, schema } },
            // A conversa do cliente não fica guardada no provedor para consulta posterior.
            store: false,
          },
          { signal },
        )
        .catch((error: unknown) => {
          throw error instanceof OpenAI.APIError ? new AiProviderError(error.status) : error;
        });
      const { status, incomplete_details: details, output, output_text: text, usage } = response;
      const refused = output.some(
        (item) => item.type === "message" && item.content.some((part) => part.type === "refusal"),
      );
      const isComplete = status === "completed" && !refused && text !== "";
      return {
        text: isComplete ? text : null,
        stopReason: isComplete ? null : refused ? "refusal" : (details?.reason ?? status ?? null),
        inputTokens: usage?.input_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
      };
    },
  };
}
