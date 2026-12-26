import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PanelPageSkeleton, Section } from "@/components/panel/page";
import { RetentionForm } from "@/components/settings/retention-form";
import { getPeriods } from "@/server/modules/privacy/periods";
import { principalWith } from "../../current-principal";
import { SettingsPage } from "../settings-page";

export const metadata: Metadata = { title: "Privacidade" };

export default function PrivacyPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton rows={4} />}>
      <Privacy />
    </Suspense>
  );
}

async function Privacy() {
  const { tenantId } = await principalWith("privacy.manage");
  return (
    <SettingsPage
      title="Privacidade"
      lead="Só o dono do negócio vê esta página e mexe nos dados pessoais dos clientes."
    >
      <Section
        title="Por quanto tempo guardar"
        detail="Passou do prazo, o sistema apaga sozinho, e não tem volta."
      >
        <RetentionForm periods={await getPeriods(tenantId)} />
      </Section>
      <Section title="Quando um cliente pede os dados dele">
        <p className="text-pretty">
          Pela LGPD, ele pode pedir uma cópia do que você guarda sobre ele, e pedir para apagar. Os
          dois botões ficam no cadastro da pessoa, em{" "}
          <Link href="/painel/clientes" className="underline underline-offset-4">
            Clientes
          </Link>
          .
        </p>
      </Section>
    </SettingsPage>
  );
}
