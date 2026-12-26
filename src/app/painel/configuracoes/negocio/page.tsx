import type { Metadata } from "next";
import { Suspense } from "react";
import { PanelPageSkeleton, Section } from "@/components/panel/page";
import { ProfileForm } from "@/components/settings/profile-form";
import { SlugForm } from "@/components/settings/slug-form";
import { getProfile } from "@/server/modules/business/profile";
import { getEnv } from "@/server/platform/config/env";
import { loadAgendaSetup } from "../../agenda-setup";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Dados do negócio" };

export default function BusinessPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton />}>
      <Business />
    </Suspense>
  );
}

async function Business() {
  const principal = await principalWith("business.manage");
  const profile = await getProfile(principal.tenantId);
  const { setup } = await loadAgendaSetup(principal);
  return (
    <SettingsPage
      title="Dados do negócio"
      lead="O que o cliente vê na página pública e ouve do robô."
    >
      <ProfileForm profile={profile} setup={setup} />
      <Section
        title="Link da página pública"
        detail="É por ele que o cliente marca sozinho. Se você trocar, o link antigo continua valendo."
      >
        <SlugForm slug={principal.tenant.slug} baseUrl={`${getEnv().APP_URL}/agendar/`} />
      </Section>
    </SettingsPage>
  );
}
