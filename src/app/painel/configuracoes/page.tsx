import type { Metadata } from "next";
import { Suspense } from "react";
import { LinkList, LinkRow } from "@/components/panel/link-list";
import { PanelPage, PanelPageSkeleton, Section } from "@/components/panel/page";
import { principalWith } from "../current-principal";

export const metadata: Metadata = { title: "Configurações" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<PanelPageSkeleton rows={8} />}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  const { permissions } = await principalWith("business.manage");
  return (
    <PanelPage title="Configurações">
      <div className="max-w-2xl">
        {permissions.has("catalog.manage") && (
          <div className="mb-10 lg:hidden">
            <Section title="Cadastros">
              <LinkList>
                <LinkRow
                  href="/painel/servicos"
                  title="Serviços"
                  detail="O que dá para marcar, duração e preço"
                />
                <LinkRow
                  href="/painel/profissionais"
                  title="Profissionais"
                  detail="Quem atende, o que faz e quando"
                />
              </LinkList>
            </Section>
          </div>
        )}
        <Section title="Negócio">
          <LinkList>
            <LinkRow
              href="/painel/configuracoes/negocio"
              title="Dados do negócio"
              detail="Nome, endereço, formas de pagamento e o link da página pública"
            />
            <LinkRow
              href="/painel/configuracoes/funcionamento"
              title="Funcionamento"
              detail="Dias e horas em que abre, feriados e folgas"
            />
            <LinkRow
              href="/painel/configuracoes/regras"
              title="Regras de agendamento"
              detail="Até quando o cliente cancela e remarca sozinho, lista de espera"
            />
            {permissions.has("team.manage") && (
              <LinkRow
                href="/painel/configuracoes/equipe"
                title="Equipe"
                detail="Quem entra no painel e o que pode fazer"
              />
            )}
          </LinkList>
        </Section>
        <Section title="Robô e mensagens">
          <LinkList>
            {permissions.has("ai.manage") && (
              <>
                <LinkRow
                  href="/painel/configuracoes/robo"
                  title="Robô"
                  detail="Nome, tom, o que ele resolve sozinho e as mensagens padrão"
                />
                <LinkRow
                  href="/painel/configuracoes/respostas"
                  title="Respostas prontas"
                  detail="O que ele responde sobre estacionamento, convênios e outros assuntos"
                />
              </>
            )}
            <LinkRow
              href="/painel/configuracoes/mensagens"
              title="WhatsApp e lembretes"
              detail="Número ligado ou desligado, lembretes e silêncio à noite"
            />
          </LinkList>
        </Section>
        <Section title="Sistema">
          <LinkList>
            {permissions.has("privacy.manage") && (
              <LinkRow
                href="/painel/configuracoes/privacidade"
                title="Privacidade"
                detail="Por quanto tempo guardar as conversas e os cadastros"
              />
            )}
            <LinkRow
              href="/painel/configuracoes/situacao"
              title="Situação"
              detail="O que está ligado e os envios que não chegaram"
            />
          </LinkList>
        </Section>
      </div>
    </PanelPage>
  );
}
