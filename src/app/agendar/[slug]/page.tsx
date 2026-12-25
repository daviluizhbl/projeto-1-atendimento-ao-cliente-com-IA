import type { Metadata } from "next";
import { Suspense } from "react";
import { Booking } from "@/components/public-page/booking";
import { PublicFrame, PublicSkeleton } from "@/components/public-page/frame";
import { localDate } from "@/lib/time";
import { businessOf, catalogFor, visitorOf, type SlugParams } from "./visit";

/** O link é compartilhado em conversa: quem o recebe vê de quem é antes de abrir. */
export async function generateMetadata({ params }: { params: SlugParams }): Promise<Metadata> {
  const { name } = await businessOf(params);
  const title = `Marcar horário: ${name}`;
  const description = "Escolha o serviço, o dia e a hora. Leva um minuto.";
  return { title: { absolute: title }, description, openGraph: { title, description } };
}

export default function BookingPage({ params }: { params: SlugParams }) {
  return (
    <Suspense fallback={<PublicSkeleton />}>
      <OpenBooking params={params} />
    </Suspense>
  );
}

async function OpenBooking({ params }: { params: SlugParams }) {
  const business = await businessOf(params);
  const { services, canConfirmPhone, business: profile } = await catalogFor(business);
  const visitor = await visitorOf(business);
  return (
    <PublicFrame
      business={profile}
      link={{ href: `/agendar/${business.slug}/horarios`, text: "Seus horários" }}
    >
      <Booking
        slug={business.slug}
        business={profile}
        services={services}
        canConfirmPhone={canConfirmPhone}
        visitorPhone={visitor?.phone ?? null}
        today={localDate(new Date(), profile.timezone)}
      />
    </PublicFrame>
  );
}
