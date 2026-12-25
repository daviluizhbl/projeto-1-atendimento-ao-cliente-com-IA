import { describe, expect, it } from "vitest";
import { changeRules } from "./change-rules";

describe("até quando o cliente mexe no horário sozinho", () => {
  it.each([
    [120, 120, "Dá para mudar ou cancelar por aqui até 2 h antes."],
    [0, 0, "Dá para mudar ou cancelar por aqui até a hora marcada."],
    [1440, 90, "Dá para mudar por aqui até 1 h 30 min antes, e cancelar até 1 dia antes."],
  ])("cancelar %i min antes, mudar %i min antes", (cancel, move, text) => {
    expect(changeRules({ cancelMinNoticeMinutes: cancel, rescheduleMinNoticeMinutes: move })).toBe(
      text,
    );
  });
});
