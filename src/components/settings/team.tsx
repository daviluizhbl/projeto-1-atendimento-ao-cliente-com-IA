"use client";

import { cn } from "cn";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import * as z from "zod/mini";
import { useRequest } from "@/components/api/use-request";
import { changesIn } from "@/components/form/edits";
import { CheckField, FieldGroup, SelectField, TextField } from "@/components/form/fields";
import { FailureNotice, Form, SubmitRow } from "@/components/form/form";
import { textOf } from "@/components/form/read";
import { useAnnounce } from "@/components/notices";
import { Section } from "@/components/panel/page";
import { ROLE_LABELS } from "@/components/panel/signed-in-as";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useDialog } from "@/components/use-dialog";
import type { MemberRole } from "@/generated/prisma/enums";
import { formatDayAndTime } from "@/lib/format";

interface Named {
  id: string;
  name: string;
}

interface Access {
  role: MemberRole;
  /** Quem esta pessoa é na agenda. */
  professional: Named | null;
  canViewAllSchedules: boolean;
}

interface Member extends Access, Named {
  email: string;
  active: boolean;
}

interface Invite extends Access {
  id: string;
  email: string;
  expiresAt: Date;
  emailSent: boolean;
}

interface TeamProps {
  members: Member[];
  invites: Invite[];
  professionals: Named[];
  /** Só um dono mexe em outro dono. */
  canManageOwners: boolean;
  /** O vínculo de quem está vendo. */
  myId: string;
  email: "real" | "fake" | "off";
  timezone: string;
  now: Date;
}

export function Team({ members, invites, email, myId, timezone, now, ...rules }: TeamProps) {
  /** Nulo: um convite. */
  const { current, open, close } = useDialog<{ member: Member | null }>();
  const taken = new Set(members.map(({ professional }) => professional?.id));
  const free = rules.professionals.filter(({ id }) => !taken.has(id));

  return (
    <>
      <ul role="list" aria-label="Quem entra no painel" className="divide-y border-y">
        {members.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            isMe={member.id === myId}
            onEdit={
              member.role !== "owner" || rules.canManageOwners ? () => open({ member }) : null
            }
          />
        ))}
      </ul>
      <Section
        title="Convites"
        detail="A pessoa recebe um link por e-mail, que vale 7 dias."
        actions={
          <Button size="sm" onClick={() => open({ member: null })}>
            <UserPlus size={18} />
            Convidar
          </Button>
        }
      >
        {email !== "real" && (
          <p className="mb-4 rounded-md bg-muted px-3 py-2.5 text-sm text-pretty">
            {email === "off"
              ? "O envio de e-mail não está configurado nesta instalação: ainda não dá para convidar."
              : "O e-mail desta instalação é de demonstração: o convite fica registrado, mas nada chega."}
          </p>
        )}
        {invites.length > 0 ? (
          <ul role="list" aria-label="Convites em aberto" className="divide-y border-y">
            {invites.map((invite) => (
              <InviteRow key={invite.id} {...{ invite, timezone, now }} />
            ))}
          </ul>
        ) : (
          <p className="border-y py-4 text-muted-foreground">Nenhum convite em aberto.</p>
        )}
      </Section>
      {current && <AccessDialog {...current} {...rules} professionals={free} onClose={close} />}
    </>
  );
}

function AccessDialog({ member, ...rules }: DialogProps & { member: Member | null }) {
  if (!member) return <InviteDialog {...rules} />;
  const { professional } = member;
  const professionals = professional ? [professional, ...rules.professionals] : rules.professionals;
  return <MemberDialog member={member} {...rules} professionals={professionals} />;
}

const describeAccess = ({ role, professional, canViewAllSchedules }: Access): string =>
  [
    ROLE_LABELS[role],
    professional && `atende como ${professional.name}`,
    role === "staff" && canViewAllSchedules && "vê a agenda de todos",
  ]
    .filter(Boolean)
    .join(" · ");

interface MemberRowProps {
  member: Member;
  isMe: boolean;
  /** Nulo: quem está vendo não pode mexer nesta pessoa. */
  onEdit: (() => void) | null;
}

function MemberRow({ member, isMe, onEdit }: MemberRowProps) {
  const { name, email, active } = member;
  const label = isMe ? `${name} (você)` : name;
  return (
    <li
      className={cn(
        "relative px-2 py-3",
        onEdit && "transition-colors hover:bg-muted",
        !active && "text-muted-foreground",
      )}
    >
      <p className="font-semibold wrap-anywhere">
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            className="cursor-pointer text-left -outline-offset-2 after:absolute after:inset-0"
          >
            {label}
          </button>
        ) : (
          label
        )}
      </p>
      <p className="text-sm wrap-anywhere text-muted-foreground">{email}</p>
      <p className="text-sm">
        {active ? describeAccess(member) : "Acesso desligado: não entra no painel"}
      </p>
    </li>
  );
}

const invited = z.object({ invite: z.object({ emailSent: z.boolean() }) });

function InviteRow({ invite, timezone, now }: { invite: Invite; timezone: string; now: Date }) {
  const { id, email, expiresAt, emailSent } = invite;
  const announce = useAnnounce();
  const { send, progressOf, problem } = useRequest();
  const isExpired = expiresAt <= now;
  const url = `/api/team/invites/${id}`;
  return (
    <li className="px-2 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold wrap-anywhere">{email}</p>
          <p className="text-sm">{describeAccess(invite)}</p>
          <p className="text-sm text-muted-foreground">
            {emailSent
              ? `${isExpired ? "Venceu" : "Vale até"} ${formatDayAndTime(expiresAt, timezone)}`
              : "O e-mail não saiu. Reenvie."}
          </p>
        </div>
        <div className="flex gap-2">
          <PendingButton
            variant="outline"
            size="sm"
            {...progressOf("resend")}
            pendingLabel="Enviando…"
            aria-label={`Reenviar convite de ${email}`}
            onClick={() =>
              send({
                action: "resend",
                method: "POST",
                url: `${url}/resend`,
                schema: invited,
                onDone: ({ invite: { emailSent: isSent } }) =>
                  announce(
                    isSent
                      ? "Convite reenviado. O link anterior deixou de valer."
                      : "O e-mail não saiu de novo. Reenvie daqui a pouco.",
                  ),
              })
            }
          >
            Reenviar
          </PendingButton>
          <PendingButton
            variant="ghost"
            size="sm"
            {...progressOf("cancel")}
            pendingLabel="Cancelando…"
            aria-label={`Cancelar convite de ${email}`}
            onClick={() =>
              send({
                action: "cancel",
                method: "DELETE",
                url,
                onDone: () => announce("Convite cancelado. O link não vale mais."),
              })
            }
          >
            Cancelar
          </PendingButton>
        </div>
      </div>
      <FailureNotice problem={problem} className="mt-2" />
    </li>
  );
}

const accessOf = (form: FormData) => ({
  role: textOf(form, "role"),
  professionalId: textOf(form, "professionalId") || null,
  canViewAllSchedules: form.has("canViewAllSchedules"),
});

interface DialogProps {
  /** Quem ainda não é de outra conta. */
  professionals: Named[];
  canManageOwners: boolean;
  onClose: () => void;
}

function InviteDialog({ onClose, ...rules }: DialogProps) {
  const announce = useAnnounce();
  const request = useRequest();

  const save = (form: FormData) =>
    request.send({
      method: "POST",
      url: "/api/team/invites",
      body: { email: textOf(form, "email"), ...accessOf(form) },
      schema: invited,
      onDone: ({ invite }) => {
        announce(
          invite.emailSent
            ? "Convite enviado."
            : "Convite criado, mas o e-mail não saiu. Reenvie daqui a pouco.",
        );
        onClose();
      },
    });

  return (
    <Dialog title="Convidar para a equipe" onClose={onClose}>
      <Form request={request} onSubmit={save}>
        <TextField
          label="E-mail"
          name="email"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <AccessFields {...rules} />
        <SubmitRow request={request} label="Enviar convite" pendingLabel="Enviando…" />
      </Form>
    </Dialog>
  );
}

function MemberDialog({ member, onClose, ...rules }: DialogProps & { member: Member }) {
  const announce = useAnnounce();
  const request = useRequest();

  const save = (data: FormData, form: HTMLFormElement) =>
    request.send({
      method: "PATCH",
      url: `/api/team/${member.id}`,
      body: changesIn(form, { ...accessOf(data), active: data.has("active") }),
      onDone: () => {
        announce("Acesso salvo. Vale já na próxima página que a pessoa abrir.");
        onClose();
      },
    });

  return (
    <Dialog title={member.name} onClose={onClose}>
      <Form request={request} onSubmit={save}>
        <AccessFields access={member} {...rules} />
        <CheckField
          name="active"
          label="Pode entrar no painel"
          hint="Desmarcado, a pessoa sai na hora de onde estiver conectada, e os convites que ela mandou deixam de valer."
          defaultChecked={member.active}
        />
        <SubmitRow request={request} label="Salvar acesso" />
      </Form>
    </Dialog>
  );
}

const ROLE_HINTS: Record<MemberRole, string> = {
  staff: "Vê e muda só a própria agenda.",
  admin: "Agenda de todos, atendimentos, clientes, cadastros e configurações.",
  owner: "O mesmo que a administração, e também mexe em outros donos.",
};
const ROLES: MemberRole[] = ["staff", "admin", "owner"];

interface AccessFieldsProps extends Omit<DialogProps, "onClose"> {
  access?: Access;
}

function AccessFields({ access, professionals, canManageOwners }: AccessFieldsProps) {
  const [role, setRole] = useState(access?.role ?? "staff");
  return (
    <>
      <FieldGroup label="Papel" name="role">
        {ROLES.filter((each) => each !== "owner" || canManageOwners).map((each) => (
          <CheckField
            key={each}
            type="radio"
            name="role"
            value={each}
            label={ROLE_LABELS[each]}
            hint={ROLE_HINTS[each]}
            defaultChecked={(access?.role ?? "staff") === each}
            onChange={() => setRole(each)}
          />
        ))}
      </FieldGroup>
      <SelectField
        label="Atende como"
        name="professionalId"
        hint="Liga a conta à agenda de um profissional. Cada um só pode ser de uma conta."
        defaultValue={access?.professional?.id ?? ""}
      >
        <option value="">Não atende</option>
        {professionals.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </SelectField>
      {role === "staff" && (
        <CheckField
          name="canViewAllSchedules"
          label="Ver a agenda de todos"
          hint="Só ver: mudar continua sendo só a própria."
          defaultChecked={access?.canViewAllSchedules}
        />
      )}
    </>
  );
}
