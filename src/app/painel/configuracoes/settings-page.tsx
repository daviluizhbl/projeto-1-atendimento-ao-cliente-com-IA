import { PanelPage } from "@/components/panel/page";

interface SettingsPageProps {
  title: string;
  lead?: React.ReactNode;
  children: React.ReactNode;
}

/** Uma página dentro de Configurações: a volta e a largura de formulário são as mesmas. */
export const SettingsPage = ({ title, lead, children }: SettingsPageProps) => (
  <PanelPage
    title={title}
    lead={lead}
    back={{ href: "/painel/configuracoes", label: "Configurações" }}
  >
    <div className="max-w-2xl">{children}</div>
  </PanelPage>
);
