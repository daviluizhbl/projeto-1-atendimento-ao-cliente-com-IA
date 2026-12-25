import type { Metadata } from "next";
import { Suspense } from "react";
import { PublicFrame, PublicSkeleton } from "@/components/public-page/frame";
import { MyAppointments } from "@/components/public-page/my-appointments";
import { localDate } from "@/lib/time";
import { listUpcomingAppointments } from "@/server/modules/scheduling/appointments";
import { businessOf, catalogFor, visitorOf, type SlugParams } from "../visit";

export const metadata: Metadata = { title: { absolute: "Seus horários" }, robots: "noindex" };

export default function MyAppointmentsPage({ params }: { params: SlugParams }) {
  return (
    <Suspense fallback={<PublicSkeleton />}>
      <Upcoming params={params} />
    </Suspense>
  );
}

/** Para um serviço que saiu do catálogo depois de marcado. */
const DEFAULT_ADVANCE_DAYS = 60;

async function Upcoming({ params }: { params: SlugParams }) {
  const business = await businessOf(params, "/horarios");
  const { services, canConfirmPhone, business: profile } = await catalogFor(business);
  const visitor = await visitorOf(business);
  const appointments = visitor?.customerId
    ? await listUpcomingAppointments(business.tenantId, visitor.customerId)
    : [];
  const now = new Date();
  const hasNotice = (startsAt: Date, minutes: number) =>
    startsAt.getTime() - now.getTime() >= minutes * 60_000;

  return (
    <PublicFrame
      business={profile}
      link={{ href: `/agendar/${business.slug}`, text: "Marcar horário" }}
    >
      <MyAppointments
        slug={business.slug}
        business={profile}
        canConfirmPhone={canConfirmPhone}
        visitorPhone={visitor?.phone ?? null}
        today={localDate(now, profile.timezone)}
        appointments={appointments.map(({ id, startsAt, priceCents, service, professional }) => ({
          ...{ id, startsAt, priceCents, service, professional },
          canCancel: hasNotice(startsAt, profile.cancelMinNoticeMinutes),
          canMove: hasNotice(startsAt, profile.rescheduleMinNoticeMinutes),
          maxAdvanceDays:
            services.find((offered) => offered.id === service.id)?.maxAdvanceDays ??
            DEFAULT_ADVANCE_DAYS,
        }))}
      />
    </PublicFrame>
  );
}
