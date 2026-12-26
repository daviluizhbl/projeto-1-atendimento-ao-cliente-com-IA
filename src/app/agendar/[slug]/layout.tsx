import { NoticeProvider } from "@/components/notices";

/** Acima das duas páginas: quem não esperou a resposta em uma lê na outra que não deu certo. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return <NoticeProvider>{children}</NoticeProvider>;
}
