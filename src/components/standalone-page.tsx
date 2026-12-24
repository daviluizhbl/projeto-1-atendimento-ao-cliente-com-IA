import { TopBar } from "@/components/top-bar";

/** Moldura das telas fora do painel: login, erro e página não encontrada. */
export function StandalonePage({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TopBar className="max-w-104">
        <p className="text-lg font-bold">AgendaIA</p>
      </TopBar>
      <main className="mx-auto max-w-104 px-4 py-8 text-pretty sm:py-16">{children}</main>
    </>
  );
}
