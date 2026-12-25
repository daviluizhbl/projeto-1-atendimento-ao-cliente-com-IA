"use client";

import { useRequest } from "@/components/api/use-request";
import { changesIn, checksIn } from "@/components/form/edits";
import { CheckField, FieldGroup, TextAreaField, TextField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { textOf, wholeOf } from "@/components/form/read";
import { CATEGORY_LABELS } from "@/components/inbox/labels";
import { useAnnounce } from "@/components/notices";
import type { ConversationCategory } from "@/generated/prisma/enums";

interface AiSettings {
  enabled: boolean;
  assistantName: string;
  tone: string;
  executeConfidence: number;
  clarifyConfidence: number;
  automatedCategories: ConversationCategory[];
  greetingMessage: string | null;
  handoffMessage: string | null;
  fallbackMessage: string | null;
}

interface AiFormProps {
  settings: AiSettings;
  /** O que o robô diz nos campos deixados em branco. */
  defaults: Record<"greetingMessage" | "handoffMessage" | "fallbackMessage", string>;
  /** Se a plataforma tem uma IA ligada. */
  platform: "real" | "fake" | "off";
}

/** Cobrança e reclamação ficam de fora: são sempre da equipe, por mais certo que ele esteja. */
const SOLVABLE: [ConversationCategory, string][] = [
  ["agendamento", "Marcar, remarcar, preços e horários"],
  ["cancelamentos", "Cancelar um horário"],
  ["suporte", "Endereço, pagamento e as respostas prontas"],
];

const CONFIDENCE = ["executeConfidence", "clarifyConfidence"] as const;

export function AiForm({ settings, defaults, platform }: AiFormProps) {
  const announce = useAnnounce();
  const request = useRequest();

  const save = (data: FormData, form: HTMLFormElement) => {
    const percents = CONFIDENCE.map((name) => [name, wholeOf(data, name)] as const);
    const wrong = percents.filter(([, percent]) => percent === null || percent > 100);
    if (wrong.length > 0) {
      return request.refuse(
        Object.fromEntries(wrong.map(([name]) => [name, "Use um número de 0 a 100."])),
      );
    }
    request.send({
      method: "PATCH",
      url: "/api/business/ai",
      body: {
        ...changesIn(form, {
          enabled: data.has("enabled"),
          assistantName: textOf(data, "assistantName"),
          tone: textOf(data, "tone"),
          ...Object.fromEntries(percents.map(([name, percent]) => [name, (percent ?? 0) / 100])),
          greetingMessage: textOf(data, "greetingMessage"),
          handoffMessage: textOf(data, "handoffMessage"),
          fallbackMessage: textOf(data, "fallbackMessage"),
        }),
        automatedCategories: checksIn(form, "automatedCategories"),
      },
      onDone: () => announce("Robô salvo. Vale a partir da próxima mensagem."),
    });
  };

  return (
    <Form request={request} onSubmit={save} className="gap-7">
      <div>
        <CheckField
          name="enabled"
          label={<strong>Usar inteligência artificial para entender as mensagens</strong>}
          hint="Desligada, o robô continua atendendo por um menu de opções numeradas."
          defaultChecked={settings.enabled}
        />
        {platform !== "real" && (
          <p className="ml-8 rounded-md bg-muted px-3 py-2.5 text-sm text-pretty">
            {platform === "off"
              ? "Nesta instalação não há IA configurada: por enquanto, o robô atende só pelo menu."
              : "Nesta instalação a IA é de demonstração: as respostas são simuladas."}
          </p>
        )}
      </div>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        <TextField
          label="Nome do assistente"
          name="assistantName"
          maxLength={40}
          autoComplete="off"
          defaultValue={settings.assistantName}
        />
        <TextField
          label="Jeito de falar"
          name="tone"
          maxLength={120}
          autoComplete="off"
          placeholder="cordial e objetivo"
          defaultValue={settings.tone}
        />
      </div>
      <FieldGroup
        label="O que ele resolve sozinho"
        name="automatedCategories"
        hint="No que ficar desmarcado, ele chama a equipe. Cobrança e reclamação vão sempre para ela."
      >
        {SOLVABLE.map(([category, hint]) => (
          <CheckField
            key={category}
            name="automatedCategories"
            value={category}
            label={CATEGORY_LABELS[category]}
            hint={hint}
            defaultChecked={settings.automatedCategories.includes(category)}
          />
        ))}
      </FieldGroup>
      <FieldGroup
        label="Quanta certeza ele precisa ter"
        hint="Entre os dois números, ele pergunta de novo antes de seguir. Abaixo do segundo, chama a equipe."
      >
        <div className="mt-1 grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <TextField
            label="Segue sozinho a partir de (%)"
            name="executeConfidence"
            inputMode="numeric"
            autoComplete="off"
            defaultValue={Math.round(settings.executeConfidence * 100)}
          />
          <TextField
            label="Chama a equipe abaixo de (%)"
            name="clarifyConfidence"
            inputMode="numeric"
            autoComplete="off"
            defaultValue={Math.round(settings.clarifyConfidence * 100)}
          />
        </div>
      </FieldGroup>
      <FieldGroup
        label="Mensagens"
        hint="Em branco, vale o texto que aparece apagado em cada campo."
      >
        <div className="mt-1 grid gap-5">
          <TextAreaField
            label="Boas-vindas"
            name="greetingMessage"
            maxLength={500}
            placeholder={defaults.greetingMessage}
            defaultValue={settings.greetingMessage ?? ""}
          />
          <TextAreaField
            label="Ao chamar a equipe"
            name="handoffMessage"
            maxLength={500}
            placeholder={defaults.handoffMessage}
            defaultValue={settings.handoffMessage ?? ""}
          />
          <TextAreaField
            label="Quando não entende"
            name="fallbackMessage"
            maxLength={500}
            placeholder={defaults.fallbackMessage}
            defaultValue={settings.fallbackMessage ?? ""}
          />
        </div>
      </FieldGroup>
      <SubmitRow request={request} label="Salvar robô" />
    </Form>
  );
}
