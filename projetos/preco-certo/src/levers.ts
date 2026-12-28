import { problemOf, readForm, type Choices, type Fields } from "./form.ts";
import { perClient } from "./model.ts";
import { MODELS } from "./research.ts";

// O que dá para mudar, uma coisa por vez, e quanto cada uma muda o que sobra de um assinante.

export interface Lever {
  /** Completa "O que mais muda a conta é". */
  subject: string;
  label: string;
  fields?: Partial<Fields>;
  choices?: Partial<Choices>;
}

export interface Weighed extends Lever {
  /** Reais por assinante e por mês, a mais ou a menos. */
  delta: number;
}

const typed = (value: number): string =>
  value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/** Mensagens do robô com que se compara: poucas, para quem já usa o normal, e o normal. */
const [SHORT_TALK, USUAL_TALK] = [3, 5];
const [CHEAP_MODEL, STRONG_MODEL] = ["haiku-5-5", "sonnet-5-6"];

function options(fields: Fields, choices: Choices): Lever[] {
  const { plan, clients } = readForm(fields, choices);
  const model = choices.model === STRONG_MODEL ? CHEAP_MODEL : STRONG_MODEL;
  const modelName = MODELS.find(({ id }) => id === model)?.name ?? "";
  const talk = plan.messages > SHORT_TALK ? SHORT_TALK : USUAL_TALK;
  return [
    plan.isMetaPaidByClient
      ? {
          ...{ subject: "quem paga a Meta", label: "Você pagar as mensagens à Meta" },
          choices: { payer: "me" },
        }
      : {
          ...{ subject: "quem paga a Meta", label: "O assinante pagar as mensagens à Meta" },
          choices: { payer: "client" },
        },
    {
      ...{ subject: "o preço", label: "Cobrar R$ 10 a mais" },
      fields: { price: typed(plan.price + 10) },
    },
    plan.reminders > 1
      ? {
          subject: "quantos lembretes saem",
          label: `Um lembrete por horário em vez de ${typed(plan.reminders)}`,
          fields: { reminders: "1" },
        }
      : {
          subject: "quantos lembretes saem",
          label: `Dois lembretes por horário em vez de ${plan.reminders === 1 ? "um" : "nenhum"}`,
          fields: { reminders: "2" },
        },
    {
      subject: "quantas mensagens o robô manda",
      label: `O robô marcar em ${talk} mensagens em vez de ${typed(plan.messages)}`,
      fields: { messages: typed(talk) },
    },
    {
      ...{ subject: "o modelo de IA", label: `Trocar a IA pelo ${modelName}` },
      choices: { model },
    },
    {
      ...{ subject: "quantos assinantes você tem" },
      label: `Ter ${typed(clients * 2)} assinantes em vez de ${typed(clients)}`,
      fields: { clients: typed(clients * 2) },
    },
    choices.receiving === "hand"
      ? {
          ...{ subject: "como você recebe", label: "Receber por Pix ou boleto automático" },
          choices: { receiving: "pix" },
        }
      : {
          ...{ subject: "como você recebe", label: "Receber no Pix, na mão e sem taxa" },
          choices: { receiving: "hand" },
        },
  ];
}

/** Da mudança que mais pesa à que menos pesa. Fica de fora a que não cabe no formulário. */
export function leversFor(fields: Fields, choices: Choices): Weighed[] {
  const leftWith = (lever: Omit<Lever, "subject" | "label">) => {
    const next = readForm({ ...fields, ...lever.fields }, { ...choices, ...lever.choices });
    return perClient(next.plan, next.clients).left;
  };
  const now = leftWith({});
  return options(fields, choices)
    .filter((lever) => !problemOf({ ...fields, ...lever.fields }))
    .map((lever) => ({ ...lever, delta: leftWith(lever) - now }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}
