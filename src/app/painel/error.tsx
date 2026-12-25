"use client";

import { PANEL_WIDTH } from "@/components/panel/page";
import { ProblemPage } from "@/components/problem-page";

/** O menu continua: quebrou uma página, e não o painel inteiro. */
export default function PanelErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className={`${PANEL_WIDTH} py-5 lg:py-8`}>
      <ProblemPage retry={retry} />
    </div>
  );
}
