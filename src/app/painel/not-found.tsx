import type { Metadata } from "next";
import Link from "next/link";
import { PanelPage } from "@/components/panel/page";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Não encontrado" };

export default function PanelNotFound() {
  return (
    <PanelPage
      title="Não encontramos o que você procura"
      lead="Pode ter sido apagado, ou o endereço está errado."
    >
      <Button asChild>
        <Link href="/painel">Ir para a agenda de hoje</Link>
      </Button>
    </PanelPage>
  );
}
