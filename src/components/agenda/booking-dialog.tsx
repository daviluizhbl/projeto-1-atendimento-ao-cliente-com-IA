"use client";

import Link from "next/link";
import { useState } from "react";
import { useRequest } from "@/components/api/use-request";
import { SelectField } from "@/components/form/fields";
import { Form, SubmitRow } from "@/components/form/form";
import { useAnnounce } from "@/components/notices";
import { Dialog } from "@/components/ui/dialog";
import { formatDayAndTime, formatDuration, formatPrice } from "@/lib/format";
import { CustomerField, customerFieldsOf, NO_CUSTOMER, type CustomerDraft } from "./customer-field";
import { OwnAgendaNote } from "./own-agenda-note";
import type { AgendaSetup } from "./setup";
import { instantOf, SlotFields, useAlternatives, type SlotDraft } from "./slot-fields";

export interface BookingPrefill {
  date?: string;
  time?: string;
  professionalId?: string;
  customer?: CustomerDraft["chosen"];
}

interface BookingDialogProps {
  setup: AgendaSetup;
  prefill: BookingPrefill;
  onClose: () => void;
}

export function BookingDialog({ setup, prefill, onClose }: BookingDialogProps) {
  return (
    <Dialog title="Marcar horário" onClose={onClose}>
      {setup.services.length > 0 ? (
        <BookingForm {...{ setup, prefill, onClose }} />
      ) : (
        <NothingToBook setup={setup} />
      )}
    </Dialog>
  );
}

/** Marcar depende de um serviço com quem o faça. */
const NothingToBook = ({ setup: { writes } }: { setup: AgendaSetup }) => (
  <p className="text-pretty">
    {writes.kind === "all" ? (
      <>
        Falta um serviço em uso, com quem o faça.{" "}
        <Link href="/painel/servicos" className="underline underline-offset-4">
          Ver os serviços
        </Link>
      </>
    ) : (
      "Você ainda não faz nenhum serviço. Peça a quem administra o negócio para escolher os seus."
    )}
  </p>
);

function BookingForm({ setup, prefill, onClose }: BookingDialogProps) {
  const { timezone, services, professionals } = setup;
  const announce = useAnnounce();
  const request = useRequest();
  const [customer, setCustomer] = useState<CustomerDraft>({
    ...NO_CUSTOMER,
    chosen: prefill.customer ?? null,
  });
  const [serviceId, setServiceId] = useState(services.length === 1 ? (services[0]?.id ?? "") : "");
  const [professionalId, setProfessionalId] = useState(
    prefill.professionalId ?? (professionals.length === 1 ? (professionals[0]?.id ?? "") : ""),
  );
  const [slot, setSlot] = useState<SlotDraft>({
    date: prefill.date ?? setup.today,
    time: prefill.time ?? "",
  });
  const { alternatives, remember } = useAlternatives(`${serviceId} ${professionalId}`);

  const service = services.find(({ id }) => id === serviceId);
  const team = professionals.filter(
    ({ id }) => !service || service.professionalIds.includes(id) || id === professionalId,
  );

  const book = () => {
    const startsAt = instantOf(slot, timezone);
    const who = customerFieldsOf(customer);
    if (!service || !startsAt || Object.keys(who).length === 0) {
      request.refuse({
        ...(Object.keys(who).length === 0 && { customerName: "Informe nome ou telefone." }),
        ...(!service && { serviceId: "Escolha o serviço." }),
        ...(!startsAt && { startsAt: "Escolha o dia e a hora." }),
      });
      return;
    }
    request.send({
      method: "POST",
      url: "/api/appointments",
      body: { ...who, serviceId, professionalId: professionalId || null, startsAt },
      onFailure: remember,
      onDone: () => {
        announce(`Horário marcado para ${formatDayAndTime(startsAt, timezone)}.`);
        onClose();
      },
    });
  };

  return (
    <Form request={request} onSubmit={book}>
      <OwnAgendaNote setup={setup} />
      <CustomerField value={customer} onChange={setCustomer} canSearch={setup.seesCustomers} />
      <SelectField
        label="Serviço"
        name="serviceId"
        value={serviceId}
        onChange={(event) => setServiceId(event.target.value)}
      >
        <option value="" disabled>
          Escolha
        </option>
        {services.map(({ id, name, durationMinutes, priceCents }) => (
          <option key={id} value={id}>
            {name} ({formatDuration(durationMinutes)}, {formatPrice(priceCents)})
          </option>
        ))}
      </SelectField>
      {professionals.length > 1 && (
        <SelectField
          label="Profissional"
          name="professionalId"
          value={professionalId}
          onChange={(event) => setProfessionalId(event.target.value)}
        >
          <option value="">Quem estiver livre</option>
          {team.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </SelectField>
      )}
      <SlotFields
        value={slot}
        onChange={setSlot}
        timezone={timezone}
        alternatives={alternatives}
        openingsUrl={(span) =>
          service
            ? `/api/availability?${new URLSearchParams({
                ...span,
                serviceId,
                ...(professionalId && { professionalId }),
              })}`
            : null
        }
      />
      <SubmitRow request={request} label="Marcar horário" pendingLabel="Marcando…" />
    </Form>
  );
}
