import { Suspense } from "react";
import { LogoutButton } from "@/components/auth/logout-button";
import { BusinessSwitcher } from "@/components/panel/business-switcher";
import { NoticeProvider } from "@/components/notices";
import { PanelMenu, PanelMenuSkeleton, type PanelArea } from "@/components/panel/panel-menu";
import { SessionGuard } from "@/components/panel/session-guard";
import { SignedInAs, SignedInAsSkeleton } from "@/components/panel/signed-in-as";
import { TopBar } from "@/components/top-bar";
import { listBusinesses } from "@/server/modules/auth/businesses";
import type { Principal } from "@/server/modules/auth/principal";
import { readAlerts } from "@/server/modules/health/alerts";
import { currentPrincipal } from "./current-principal";

export default function PainelLayout({ children }: { children: React.ReactNode }) {
  return (
    <NoticeProvider>
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-background focus:px-4 focus:py-3 focus:font-semibold"
      >
        Ir para o conteúdo
      </a>
      <TopBar className="max-w-6xl lg:px-6">
        <Suspense fallback={<SignedInAsSkeleton />}>
          <CurrentAccount />
        </Suspense>
        <LogoutButton />
      </TopBar>
      <Suspense fallback={<PanelMenuSkeleton />}>
        <CurrentMenu />
      </Suspense>
      {/* No celular o menu fica fixo embaixo: a última linha não pode parar atrás dele.
          `--above` é a altura do que vem antes, com ou sem o aviso amarelo. */}
      <main
        id="conteudo"
        tabIndex={-1}
        className="outline-none [--above:7rem] peer-has-[p]/avisos:[--above:10rem] max-lg:pb-20"
      >
        {children}
      </main>
    </NoticeProvider>
  );
}

async function CurrentAccount() {
  const { tenantId, tenant, user, role } = await currentPrincipal();
  const businesses = await listBusinesses(user.id);
  const others = businesses.filter((business) => business.tenantId !== tenantId);
  return (
    <>
      <SignedInAs businessName={tenant.name} personName={user.name} role={role} />
      {others.length > 0 && <BusinessSwitcher others={others} />}
    </>
  );
}

async function CurrentMenu() {
  const principal = await currentPrincipal();
  const { membershipId, tenant } = principal;
  return (
    <>
      <SessionGuard memberId={membershipId} businessName={tenant.name} />
      <PanelMenu areas={areasOf(principal)} alerts={await readAlerts(principal)} />
    </>
  );
}

function areasOf({ permissions }: Principal): PanelArea[] {
  const isAdmin = (["business.manage", "ai.manage", "team.manage"] as const).some((permission) =>
    permissions.has(permission),
  );
  return [
    ...(permissions.has("inbox.manage") ? (["inbox"] as const) : []),
    ...(permissions.has("customers.manage") ? (["customers"] as const) : []),
    ...(permissions.has("catalog.manage") ? (["catalog"] as const) : []),
    ...(isAdmin ? (["settings"] as const) : []),
  ];
}
