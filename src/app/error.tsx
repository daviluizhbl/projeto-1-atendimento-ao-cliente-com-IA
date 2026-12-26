"use client";

import { ProblemPage } from "@/components/problem-page";
import { StandalonePage } from "@/components/standalone-page";

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <StandalonePage>
      <ProblemPage retry={retry} />
    </StandalonePage>
  );
}
