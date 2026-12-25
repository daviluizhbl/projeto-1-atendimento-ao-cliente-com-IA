import type { Metadata } from "next";
import { StandalonePage } from "@/components/standalone-page";

export const metadata: Metadata = { title: "Página não encontrada" };

/** Para o cliente final: daqui não há painel nem outra página para onde ir. */
export default function BusinessNotFound() {
  return (
    <StandalonePage>
      <h1 className="text-2xl font-bold">Não encontramos este estabelecimento</h1>
      <p className="mt-2">
        Confira o endereço ou peça o link de novo a quem mandou. A página também pode ter saído do
        ar.
      </p>
    </StandalonePage>
  );
}
