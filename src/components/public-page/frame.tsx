import type { Route } from "next";
import Link from "next/link";
import { DropNoticeOnLeave } from "@/components/notices";
import { TopBar } from "@/components/top-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { PhoneLink } from "./phone-link";
import { RefreshWhenOld } from "./refresh-when-old";
import type { PublicProfile } from "./setup";

const WIDTH = "max-w-4xl";

interface PublicFrameProps<Href extends string> {
  slug: string;
  business: PublicProfile;
  /** Por quanto tempo o que está na página ainda vale. */
  freshForMs: number;
  /** A outra página do link. */
  link: { href: Route<Href>; text: string };
  children: React.ReactNode;
}

/** A página é do negócio: o nome dele no topo, e o que o cliente mais pergunta no rodapé. */
export function PublicFrame<Href extends string>({
  slug,
  business,
  freshForMs,
  link,
  children,
}: PublicFrameProps<Href>) {
  const { name, phone, address, paymentMethods } = business;
  const facts = [
    { label: "Endereço", value: address },
    { label: "Pagamento", value: paymentMethods },
    { label: "Telefone", value: phone && <PhoneLink phone={phone} /> },
  ].filter(({ value }) => value);

  return (
    <>
      <DropNoticeOnLeave />
      <RefreshWhenOld key={freshForMs} {...{ slug, freshForMs }} />
      <div className="flex min-h-dvh flex-col">
        <TopBar className={WIDTH}>
          <p className="min-w-0 flex-1 py-3 text-xl font-bold text-balance wrap-anywhere">{name}</p>
          <Link
            href={link.href}
            className="flex min-h-11 items-center font-semibold underline underline-offset-4"
          >
            {link.text}
          </Link>
        </TopBar>
        <main className={`mx-auto w-full flex-1 px-4 py-6 sm:py-10 ${WIDTH}`}>{children}</main>
        {facts.length > 0 && (
          <footer className="bg-muted">
            <dl
              className={`mx-auto flex flex-wrap gap-x-12 gap-y-4 px-4 py-6 whitespace-pre-line ${WIDTH}`}
            >
              {facts.map(({ label, value }) => (
                <div key={label} className="min-w-40">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="max-w-prose wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
          </footer>
        )}
      </div>
    </>
  );
}

export const PublicSkeleton = () => (
  <>
    <TopBar className={WIDTH}>
      <Skeleton className="h-6 w-48 bg-primary-foreground/20" />
    </TopBar>
    <main className={`mx-auto w-full px-4 py-6 sm:py-10 ${WIDTH}`}>
      <p className="sr-only">Carregando…</p>
      <Skeleton className="h-8 w-64 max-w-full" />
      <div className="mt-8 grid gap-3">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-16" />
        ))}
      </div>
    </main>
  </>
);
