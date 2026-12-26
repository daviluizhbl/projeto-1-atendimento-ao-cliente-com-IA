import type { MemberRole } from "@/generated/prisma/enums";
import { Skeleton } from "@/components/ui/skeleton";

export const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Dono(a)",
  admin: "Administração",
  staff: "Equipe",
};

interface SignedInAsProps {
  businessName: string;
  personName: string;
  role: MemberRole;
}

/** Em que negócio e com qual conta a pessoa está: o aparelho do balcão costuma ser de todos. */
export function SignedInAs({ businessName, personName, role }: SignedInAsProps) {
  return (
    <div className="min-w-0 flex-1 py-2.5 wrap-anywhere">
      <p className="text-lg leading-6 font-bold">{businessName}</p>
      <p className="text-sm text-primary-foreground/80">
        {personName} · {ROLE_LABELS[role]}
      </p>
    </div>
  );
}

export function SignedInAsSkeleton() {
  return (
    <div className="flex-1 py-2.5">
      <div className="flex h-6 items-center">
        <Skeleton className="h-4 w-40 bg-primary-foreground/20" />
      </div>
      <div className="flex h-5 items-center">
        <Skeleton className="h-3 w-32 bg-primary-foreground/20" />
      </div>
    </div>
  );
}
