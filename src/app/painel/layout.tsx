import { Suspense } from "react";
import { LogoutButton } from "@/components/auth/logout-button";
import { SignedInAs, SignedInAsSkeleton } from "@/components/panel/signed-in-as";
import { TopBar } from "@/components/top-bar";
import { currentPrincipal } from "./current-principal";

export default function PainelLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TopBar>
        <Suspense fallback={<SignedInAsSkeleton />}>
          <CurrentAccount />
        </Suspense>
        <LogoutButton />
      </TopBar>
      <main>{children}</main>
    </>
  );
}

async function CurrentAccount() {
  const { tenant, user, role } = await currentPrincipal();
  return <SignedInAs businessName={tenant.name} personName={user.name} role={role} />;
}
