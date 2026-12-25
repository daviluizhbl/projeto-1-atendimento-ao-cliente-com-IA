"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import * as z from "zod/mini";
import type { Failure } from "@/components/api/call-api";
import { instant, type Opening } from "@/components/api/schemas";
import { useRequest } from "@/components/api/use-request";
import { TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { Button } from "@/components/ui/button";
import { formatDay, formatDuration, formatPhone, formatPrice, formatTime } from "@/lib/format";
import { localDate } from "@/lib/time";
import { DayTimePicker } from "./day-time-picker";
import { changeRules } from "./change-rules";
import { CallInstead, PhoneCheck } from "./phone-check";
import type { PublicService, PublicSetup } from "./setup";
import { Slip, type SlipLine } from "./slip";
import { useLeave } from "./visit";

const booked = z.object({
  appointment: z.object({
    startsAt: instant,
    priceCents: z.number(),
    service: z.object({ name: z.string() }),
    professional: z.object({ name: z.string() }),
  }),
});
type Booked = z.infer<typeof booked>["appointment"];

/** "Tanto faz quem atende". Não se confunde com quem ainda não respondeu. */
const ANYONE = "";

interface Draft {
  serviceId: string | null;
  professionalId: string | null;
  opening: Opening | null;
  /** O último dia escolhido: quem volta a escolher a hora recomeça dele. */
  date?: string;
  /** Por que a pessoa voltou a uma pergunta que já tinha respondido. */
  notice?: { on: Step; text: string };
  done?: Booked;
}

const BLANK: Draft = { serviceId: null, professionalId: null, opening: null };

type Step = "service" | "host" | "when" | "phone" | "confirm" | "done";

const TITLES: Record<Step, string> = {
  service: "O que você quer fazer?",
  host: "Com quem?",
  when: "Que dia e que hora?",
  phone: "Confirme seu celular",
  confirm: "Tudo certo?",
  done: "Horário marcado",
};

/** O que a pessoa já escolheu, conferido com o que o negócio oferece agora. */
function readDraft(draft: Draft, services: PublicService[]) {
  const [onlyService, anotherService] = services;
  const service = anotherService ? services.find(({ id }) => id === draft.serviceId) : onlyService;
  const team = service?.professionals ?? [];
  const wished = team.length === 1 ? team[0]?.id : draft.professionalId;
  const { opening } = draft;
  const wishes = wished === ANYONE || team.some(({ id }) => id === wished);
  // Em "tanto faz", o primeiro é quem o servidor escolheria: o resumo já diz o nome.
  const hostId = wished === ANYONE ? opening?.professionalIds[0] : wished;
  const host = team.find(({ id }) => id === hostId);
  return { service, team, wished: wishes ? wished : undefined, opening, host };
}

/** Uma pergunta por vez. O que já foi respondido fica na ficha, e dá para trocar. */
export function Booking({ services, ...setup }: PublicSetup & { services: PublicService[] }) {
  const { slug, business, canConfirmPhone, visitorPhone, today } = setup;
  const { timezone } = business;
  const [draft, setDraft] = useState(BLANK);
  const [name, setName] = useState("");
  const { leave, problem: leaveProblem } = useLeave(slug, () => setName(""));
  const { service, team, wished, opening, host } = readDraft(draft, services);

  const step: Step = draft.done
    ? "done"
    : !service
      ? "service"
      : wished === undefined
        ? "host"
        : !opening || !host
          ? "when"
          : visitorPhone === null
            ? "phone"
            : "confirm";
  const { area, title, followSteps } = useStepFocus(step);

  const answer = (change: Partial<Draft>) => {
    followSteps();
    setDraft((last) => ({ ...last, notice: undefined, ...change }));
  };

  // O Next guarda a página escondida. Quem sai depois de marcar volta para uma ficha em branco,
  // e não para "Horário marcado" de um horário que pode já ter sido cancelado.
  useEffect(() => () => setDraft((last) => (last.done ? BLANK : last)), []);

  if (services.length === 0) return <NothingToBook phone={business.phone} />;
  if (draft.done) {
    return (
      <div ref={area} className="max-w-lg">
        <h1 ref={title} tabIndex={-1} className="text-2xl font-bold">
          {TITLES.done}
        </h1>
        <Slip className="mt-6" lines={describe(draft.done, setup)} />
        <p className="mt-4 text-pretty">{changeRules(business)}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild>
            <Link href={`/agendar/${slug}/horarios`}>Ver seus horários</Link>
          </Button>
          <Button variant="outline" onClick={() => answer(BLANK_AGAIN)}>
            Marcar outro
          </Button>
        </div>
      </div>
    );
  }

  const lines: SlipLine[] = [
    {
      label: "Serviço",
      value: service && `${service.name}, ${formatDuration(service.durationMinutes)}`,
      action: services.length > 1 ? change("serviço", () => answer(BLANK_AGAIN)) : undefined,
    },
    {
      label: "Com quem",
      value: host?.name ?? (wished === ANYONE && "Tanto faz"),
      action:
        team.length > 1
          ? change("profissional", () => answer({ professionalId: null, opening: null }))
          : undefined,
    },
    {
      label: "Dia e hora",
      value: opening && <DayAndTime startsAt={opening.startsAt} timezone={timezone} />,
      action: change("dia e hora", () => answer({ opening: null })),
    },
    { label: "Preço", value: service && formatPrice(service.priceCents) },
    {
      label: "Celular",
      value: visitorPhone && formatPhone(visitorPhone),
      action: { text: "Não é você?", onClick: leave },
    },
  ];

  return (
    <>
      <h1 className="text-2xl font-bold">Marcar horário</h1>
      {!canConfirmPhone && (
        <div className="mt-3 rounded-lg bg-muted px-4 py-3">
          <CallInstead phone={business.phone} />
        </div>
      )}
      <div
        ref={area}
        className="mt-6 scroll-mt-4 gap-x-12 lg:flex lg:flex-row-reverse lg:items-start"
      >
        <div className="lg:sticky lg:top-6 lg:w-80 lg:shrink-0">
          <Slip lines={lines} className="max-lg:mb-8" />
          <FailureNotice problem={leaveProblem} className="max-lg:mb-8 lg:mt-3" />
        </div>
        <section aria-labelledby="pergunta" className="min-w-0 flex-1">
          <h2 id="pergunta" ref={title} tabIndex={-1} className="text-xl font-bold">
            {TITLES[step]}
          </h2>
          {draft.notice?.on === step && (
            <p role="alert" className="mt-3 text-pretty text-destructive">
              {draft.notice.text}
            </p>
          )}
          <div className="mt-4">
            {step === "service" ? (
              <ServiceList
                services={services}
                onChoose={(serviceId) => answer({ ...BLANK_AGAIN, serviceId })}
              />
            ) : step === "host" ? (
              <HostList
                team={team}
                onChoose={(professionalId) => answer({ professionalId, opening: null })}
              />
            ) : step === "when" && service ? (
              <DayTimePicker
                openingsUrl={(span) =>
                  `/api/public/${slug}/availability?${new URLSearchParams({
                    ...span,
                    serviceId: service.id,
                    ...(wished && { professionalId: wished }),
                  })}`
                }
                timezone={timezone}
                today={today}
                initialDate={draft.date}
                maxAdvanceDays={service.maxAdvanceDays}
                onChoose={(chosen) =>
                  answer({ opening: chosen, date: localDate(chosen.startsAt, timezone) })
                }
              />
            ) : step === "phone" ? (
              <PhoneCheck {...{ slug, canConfirmPhone, business }} />
            ) : service && host && opening ? (
              <ConfirmForm
                setup={setup}
                name={name}
                onNameChange={setName}
                wish={{ service, professionalId: host.id, startsAt: opening.startsAt }}
                onDone={(done) => answer({ done })}
                onTaken={(text) => answer({ opening: null, notice: { on: "when", text } })}
                onVisitOver={() => answer({ notice: { on: "phone", text: VISIT_OVER } })}
              />
            ) : null}
          </div>
        </section>
      </div>
    </>
  );
}

/** Tudo de novo, sem o recado nem o que já foi marcado. */
const BLANK_AGAIN: Draft = { ...BLANK, date: undefined, notice: undefined, done: undefined };

const change = (what: string, onClick: () => void) => ({
  text: "Trocar",
  name: `Trocar ${what}`,
  onClick,
});

/**
 * A pergunta que aparece recebe o foco: quem usa teclado ou leitor de tela segue de onde parou.
 * E a ficha volta para a tela, se a pessoa tinha descido até o fim de uma lista.
 */
function useStepFocus(step: Step) {
  const area = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const isFollowing = useRef(false);
  /** Só a partir da primeira resposta: ao abrir a página, o foco é do navegador. */
  const followSteps = () => {
    isFollowing.current = true;
  };

  useEffect(() => {
    if (!isFollowing.current) return;
    if (area.current && area.current.getBoundingClientRect().top < 0) {
      area.current.scrollIntoView();
    }
    title.current?.focus();
  }, [step]);
  return { area, title, followSteps };
}

const DayAndTime = ({ startsAt, timezone }: { startsAt: Date; timezone: string }) => (
  <>
    {formatDay(startsAt, timezone)}, às {formatTime(startsAt, timezone)}
  </>
);

const describe = (
  { service, professional, startsAt, priceCents }: Booked,
  { business: { timezone, address } }: PublicSetup,
): SlipLine[] => [
  { label: "Serviço", value: service.name },
  { label: "Com quem", value: professional.name },
  { label: "Dia e hora", value: <DayAndTime startsAt={startsAt} timezone={timezone} /> },
  { label: "Preço", value: formatPrice(priceCents) },
  ...(address ? [{ label: "Onde", value: address }] : []),
];

const NothingToBook = ({ phone }: { phone: string | null }) => (
  <>
    <h1 className="text-2xl font-bold">Marcar horário</h1>
    <div className="mt-3">
      <CallInstead phone={phone} />
    </div>
  </>
);

const OPTION =
  "flex w-full cursor-pointer items-center gap-4 px-3 py-3 text-left transition-colors hover:bg-muted focus-visible:-outline-offset-2";

const ServiceList = ({
  services,
  onChoose,
}: {
  services: PublicService[];
  onChoose: (id: string) => void;
}) => (
  <ul className="divide-y border-y">
    {services.map(({ id, name, description, durationMinutes, priceCents }) => (
      <li key={id}>
        <button type="button" className={OPTION} onClick={() => onChoose(id)}>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold wrap-anywhere">{name}</span>
            {description && (
              <span className="block text-sm text-pretty text-muted-foreground">{description}</span>
            )}
            <span className="block text-sm text-muted-foreground">
              {formatDuration(durationMinutes)}
            </span>
          </span>
          <span className="font-semibold tabular-nums">{formatPrice(priceCents)}</span>
        </button>
      </li>
    ))}
  </ul>
);

const HostList = ({
  team,
  onChoose,
}: {
  team: PublicService["professionals"];
  onChoose: (id: string) => void;
}) => (
  <ul className="divide-y border-y">
    {[{ id: ANYONE, name: "Tanto faz" }, ...team].map(({ id, name }) => (
      <li key={id}>
        <button type="button" className={`${OPTION} min-h-14`} onClick={() => onChoose(id)}>
          <span className="font-semibold wrap-anywhere">{name}</span>
        </button>
      </li>
    ))}
  </ul>
);

interface ConfirmFormProps {
  setup: PublicSetup;
  name: string;
  onNameChange: (name: string) => void;
  wish: { service: PublicService; professionalId: string; startsAt: Date };
  onDone: (appointment: Booked) => void;
  /** Alguém chegou antes, ou o expediente mudou. */
  onTaken: (message: string) => void;
  onVisitOver: () => void;
}

const VISIT_OVER = "A confirmação vale por uma hora. Confirme de novo para marcar.";

/** O "sim" ao resumo da ficha. Só este botão marca. */
function ConfirmForm({
  setup,
  name,
  onNameChange,
  wish,
  onDone,
  onTaken,
  onVisitOver,
}: ConfirmFormProps) {
  const { slug, business } = setup;
  const { service, professionalId, startsAt } = wish;
  const router = useRouter();
  const request = useRequest();
  /** Verdadeiro se a pessoa volta a outra pergunta: aí o recado aparece lá. */
  const handle = ({ code, message }: Failure): boolean => {
    if (code === "slot_unavailable") {
      onTaken(`${message} Escolha outro.`);
      return true;
    }
    // O preço novo aparece na ficha, e o celular volta a ser pedido.
    if (code === "price_changed" || code === "phone_verification_required") router.refresh();
    if (code !== "phone_verification_required") return false;
    onVisitOver();
    return true;
  };
  return (
    <Form
      request={request}
      onSubmit={() =>
        request.send({
          method: "POST",
          url: `/api/public/${slug}/appointments`,
          body: {
            serviceId: service.id,
            professionalId,
            startsAt,
            customerName: name,
            expectedPriceCents: service.priceCents,
          },
          schema: booked,
          onDone: ({ appointment }) => onDone(appointment),
          onFailure: handle,
        })
      }
    >
      <p className="max-w-prose text-pretty">
        Confira a ficha antes de marcar. {changeRules(business)}
      </p>
      <TextField
        label="Seu nome"
        name="customerName"
        autoComplete="name"
        maxLength={120}
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        className="max-w-sm"
      />
      <SubmitRow request={request} label="Marcar horário" pendingLabel="Marcando…" />
    </Form>
  );
}
