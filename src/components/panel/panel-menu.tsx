"use client";

import { cn } from "cn";
import {
  CalendarCheck,
  CalendarDays,
  Ellipsis,
  IdCard,
  MessagesSquare,
  NotebookText,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import * as z from "zod/mini";
import { callApi } from "@/components/api/call-api";
import { usePoll } from "@/components/api/use-poll";
import { useRequest } from "@/components/api/use-request";
import { FailureNotice, NewTabLogin } from "@/components/form/form";
import { PendingButton } from "@/components/pending-button";
import { PANEL_WIDTH } from "./page";

const ALERT_SECONDS = 15;

/** Partes do painel que só aparecem para quem pode usá-las. */
export type PanelArea = "inbox" | "customers" | "catalog" | "settings";

interface Item {
  area?: PanelArea;
  href: Route;
  label: string;
  /** No celular cabem cinco: o resto se alcança por "Mais". */
  mobileLabel?: string;
  icon: LucideIcon;
  isDesktopOnly?: boolean;
}

const ITEMS: Item[] = [
  { href: "/painel", label: "Hoje", icon: CalendarCheck },
  { href: "/painel/agenda", label: "Agenda", icon: CalendarDays },
  { area: "inbox", href: "/painel/atendimentos", label: "Atendimentos", icon: MessagesSquare },
  { area: "customers", href: "/painel/clientes", label: "Clientes", icon: Users },
  {
    area: "catalog",
    href: "/painel/servicos",
    label: "Serviços",
    icon: NotebookText,
    isDesktopOnly: true,
  },
  {
    area: "catalog",
    href: "/painel/profissionais",
    label: "Profissionais",
    icon: IdCard,
    isDesktopOnly: true,
  },
  {
    area: "settings",
    href: "/painel/configuracoes",
    label: "Configurações",
    mobileLabel: "Mais",
    icon: Ellipsis,
  },
];

/** O que espera por alguém da equipe. Nulo: não é assunto de quem está vendo. */
export interface PanelAlerts {
  waitingConversations: number | null;
  unansweredConversations: number | null;
  stuckEvents: number | null;
  /** O que o teto de mensagens pagas já segura hoje. */
  exhaustedMessages: "all" | "codes" | null;
  isUnderAttack: boolean;
}

interface PanelMenuProps {
  areas: PanelArea[];
  alerts: PanelAlerts;
}

/** Menu do painel e, logo abaixo, o aviso do que espera pela equipe, em qualquer página. */
export function PanelMenu({ areas, alerts: initial }: PanelMenuProps) {
  const { alerts, trouble } = useAlerts(initial);
  const waiting = alerts.waitingConversations ?? 0;
  const unanswered = alerts.unansweredConversations ?? 0;
  const inInbox = waiting + unanswered;
  useTitleCount(inInbox);

  return (
    <>
      <nav
        aria-label="Painel"
        className="z-30 border-t bg-muted max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:pb-[env(safe-area-inset-bottom)] lg:border-t-0 lg:border-b"
      >
        <ul role="list" className="mx-auto flex max-w-6xl max-lg:justify-around lg:gap-1 lg:px-3">
          {ITEMS.filter(({ area }) => !area || areas.includes(area)).map((item) => (
            <MenuItem key={item.href} item={item} count={item.area === "inbox" ? inInbox : 0} />
          ))}
        </ul>
      </nav>
      <AlertBanner
        {...{ waiting, unanswered, trouble }}
        stuck={alerts.stuckEvents ?? 0}
        exhausted={alerts.exhaustedMessages}
        isUnderAttack={alerts.isUnderAttack}
      />
    </>
  );
}

function MenuItem({ item, count }: { item: Item; count: number }) {
  const { href, label, mobileLabel, icon: Icon, isDesktopOnly } = item;
  const pathname = usePathname();
  const isHere = href === "/painel" ? pathname === href : pathname.startsWith(href);
  return (
    <li className={cn("max-lg:min-w-0 max-lg:flex-1", isDesktopOnly && "max-lg:hidden")}>
      <Link
        href={href}
        aria-current={pathname === href ? "page" : undefined}
        className={cn(
          "relative flex min-h-14 items-center justify-center gap-0.5 text-[0.6875rem] -outline-offset-2 transition-colors max-lg:flex-col lg:min-h-12 lg:gap-2 lg:px-3 lg:text-base",
          "after:absolute after:inset-x-2 after:h-0.75 after:rounded-full after:bg-primary max-lg:after:top-0 lg:after:inset-x-3 lg:after:bottom-0",
          isHere
            ? "font-bold"
            : "text-muted-foreground after:opacity-0 hover:text-foreground hover:after:opacity-25",
        )}
      >
        <Icon size={22} className="lg:hidden" />
        {mobileLabel ? (
          <>
            <span className="lg:hidden">{mobileLabel}</span>
            <span className="max-lg:hidden">{label}</span>
          </>
        ) : (
          <span className="max-w-full truncate">{label}</span>
        )}
        {count > 0 && (
          <span className="rounded-full bg-highlight px-1.5 text-sm leading-5 font-bold text-highlight-foreground tabular-nums max-lg:absolute max-lg:top-1 max-lg:left-1/2 max-lg:ml-1">
            {count > 99 ? "99+" : count}
            <span className="sr-only"> esperando a equipe</span>
          </span>
        )}
      </Link>
    </li>
  );
}

interface AlertBannerProps {
  waiting: number;
  unanswered: number;
  stuck: number;
  exhausted: PanelAlerts["exhaustedMessages"];
  isUnderAttack: boolean;
  trouble: Trouble | null;
}

function AlertBanner({
  waiting,
  unanswered,
  stuck,
  exhausted,
  isUnderAttack,
  trouble,
}: AlertBannerProps) {
  return (
    // Sempre na página: o leitor de tela só anuncia mudança em região que já existia.
    <div role="status" className="peer/avisos">
      {trouble && <TroubleNotice trouble={trouble} />}
      {(waiting + unanswered + stuck > 0 || exhausted || isUnderAttack) && (
        // Amarelo de marca-texto: é o que só anda se alguém da equipe agir.
        <div className="bg-highlight text-highlight-foreground">
          <div className={cn(PANEL_WIDTH, "flex flex-wrap gap-x-8 py-0.5")}>
            {waiting > 0 && (
              <Alert href="/painel/atendimentos?situacao=esperando" action="Atender">
                {waiting === 1
                  ? "1 conversa espera pela equipe."
                  : `${waiting} conversas esperam pela equipe.`}
              </Alert>
            )}
            {unanswered > 0 && (
              <Alert href="/painel/atendimentos?situacao=equipe" action="Responder">
                {unanswered === 1
                  ? "1 cliente espera resposta."
                  : `${unanswered} clientes esperam resposta.`}
              </Alert>
            )}
            {stuck > 0 && (
              <Alert href="/painel/configuracoes/situacao" action="Ver">
                {stuck === 1 ? "1 envio não chegou." : `${stuck} envios não chegaram.`}
              </Alert>
            )}
            {exhausted && (
              <Alert href="/painel/configuracoes/mensagens" action="Ver o limite">
                {exhausted === "all"
                  ? "As mensagens pagas de hoje acabaram."
                  : "Os códigos da página pública acabaram por hoje."}
              </Alert>
            )}
            {isUnderAttack && <AttackAlert />}
          </div>
        </div>
      )}
    </div>
  );
}

/** Só quem é da conta o vê. Quem já tem uma senha boa pode tirá-lo da frente. */
function AttackAlert() {
  const { send, isPending, problem } = useRequest();
  return (
    <div>
      <Alert
        href="/esqueci-a-senha"
        action="Trocar a senha"
        extra={
          <PendingButton
            variant="outline"
            size="sm"
            className="my-1"
            pending={isPending}
            pendingLabel="Só um instante…"
            onClick={() => send({ method: "DELETE", url: "/api/auth/attack-warning" })}
          >
            Já vi
          </PendingButton>
        }
      >
        Tentaram entrar na sua conta de vários lugares diferentes.
      </Alert>
      <FailureNotice problem={problem} className="my-1 bg-background" />
    </div>
  );
}

/** Um número parado parece um número certo: a tela diz que deixou de saber. */
const TroubleNotice = ({ trouble }: { trouble: Trouble }) => (
  <p className="bg-destructive/8 py-2 text-destructive">
    <span className={cn(PANEL_WIDTH, "block text-pretty")}>
      <strong>
        {trouble === "signed_out" ? "Sua sessão terminou." : "Sem resposta do servidor."}
      </strong>{" "}
      O que está na tela pode estar desatualizado.
      {trouble === "signed_out" && <NewTabLogin />}
    </span>
  </p>
);

interface AlertProps {
  href: Route;
  action: string;
  /** O que mais dá para fazer, além de ir aonde se resolve. */
  extra?: React.ReactNode;
  children: React.ReactNode;
}

function Alert({ href, action, extra, children }: AlertProps) {
  return (
    <p className="flex flex-wrap items-center gap-x-2">
      <span className="font-semibold">{children}</span>
      <Link
        href={href}
        className="inline-flex min-h-11 items-center px-1 underline underline-offset-4"
      >
        {action}
      </Link>
      {extra}
    </p>
  );
}

const alertsSchema = z.object({
  waitingConversations: z.nullable(z.number()),
  unansweredConversations: z.nullable(z.number()),
  stuckEvents: z.nullable(z.number()),
  exhaustedMessages: z.nullable(z.enum(["all", "codes"])),
  isUnderAttack: z.boolean(),
});

/** Por que o painel deixou de saber o que acontece. */
type Trouble = "signed_out" | "offline";

/** Uma falha só não diz nada: ao acordar, o celular leva uns segundos para achar a rede. */
const MISSES_TO_TELL = 2;

/** Consulta de tempos em tempos, também com a aba no fundo. */
function useAlerts(initial: PanelAlerts): { alerts: PanelAlerts; trouble: Trouble | null } {
  const fresh = { since: initial, alerts: initial, misses: 0, isSignedOut: false };
  const [polled, setPolled] = useState(fresh);
  usePoll(
    async () => {
      const { data, failure } = await callApi({ url: "/api/alerts", schema: alertsSchema });
      setPolled((last) => {
        if (data) return { ...fresh, alerts: data };
        const { alerts, misses } = last.since === initial ? last : fresh;
        const isSignedOut = failure.code === "unauthenticated";
        return { since: initial, alerts, misses: misses + 1, isSignedOut };
      });
    },
    { everyMs: ALERT_SECONDS * 1000, inBackground: true },
  );
  // A página acabou de se atualizar: o que ela trouxe é mais novo que a última consulta.
  const { alerts, misses, isSignedOut } = polled.since === initial ? polled : fresh;
  if (isSignedOut) return { alerts, trouble: "signed_out" };
  return { alerts, trouble: misses >= MISSES_TO_TELL ? "offline" : null };
}

const COUNT = /^\(\d+\) /;

/** Conta na aba do navegador, para quem está com o painel em outra janela. */
function useTitleCount(count: number): void {
  useEffect(() => {
    const plain = () => document.title.replace(COUNT, "");
    if (count === 0) return;
    const mark = () => {
      const marked = `(${count}) ${plain()}`;
      if (document.title !== marked) document.title = marked;
    };
    mark();
    // Ao trocar de página, o Next escreve o título novo por cima.
    const observer = new MutationObserver(mark);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = plain();
    };
  }, [count]);
}

export const PanelMenuSkeleton = () => (
  <div className="z-30 min-h-14 border-t bg-muted max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 lg:min-h-12 lg:border-t-0 lg:border-b" />
);
