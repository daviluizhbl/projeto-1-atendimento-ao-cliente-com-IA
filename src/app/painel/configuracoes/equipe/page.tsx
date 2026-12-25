import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton } from "@/components/panel/page";
import { Team } from "@/components/settings/team";
import { listInvites } from "@/server/modules/auth/invites";
import { listTeam } from "@/server/modules/auth/team";
import { listProfessionals } from "@/server/modules/catalog/professionals";
import { describeServices } from "@/server/modules/health/services";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Equipe" };

export default function TeamPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <TeamSettings />
    </Suspense>
  );
}

async function TeamSettings() {
  const { tenantId, tenant, membershipId, permissions } = await principalWith("team.manage");
  const members = await listTeam(tenantId);
  const invites = await listInvites(tenantId);
  const professionals = await listProfessionals(tenantId);
  return (
    <SettingsPage
      title="Equipe"
      lead="Cada pessoa entra com a própria conta, e escolhe a senha pelo convite."
    >
      <Team
        members={members}
        invites={invites}
        professionals={professionals.map(({ id, name }) => ({ id, name }))}
        canManageOwners={permissions.has("owners.manage")}
        myId={membershipId}
        email={describeServices().email}
        timezone={tenant.timezone}
        now={new Date()}
      />
    </SettingsPage>
  );
}
