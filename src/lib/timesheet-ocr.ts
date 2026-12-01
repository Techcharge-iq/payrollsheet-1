export type OcrDay =
  | { status: "PRESENT"; hours: number }
  | { status: "ABSENT" }
  | { status: "WEEKLY_OFF" };

/**
 * Reads OCR text of a monthly timesheet. Each line that starts with a day
 * number (1–31) uses its LAST token as the "Work Hrs" value:
 * a number → Present with hours, "A" → Absent, "F" → Weekly off (Friday).
 */
export function parseTimesheetOcr(text: string, daysInMonth = 31): Record<number, OcrDay> {
  const result: Record<number, OcrDay> = {};
  for (const raw of text.split(/\r?\n/)) {
    const tokens = raw.replace(/[|]/g, " ").trim().split(/\s+/).filter(Boolean);
    if (tokens.length < 2) continue;
    const day = Number(tokens[0]!.replace(/[^\d]/g, ""));
    if (!/^\d{1,2}[.)]?$/.test(tokens[0]!) || day < 1 || day > daysInMonth) continue;
    if (result[day]) continue;
    const last = tokens[tokens.length - 1]!.toUpperCase().replace(/[^\dA-Z.,]/g, "");
    if (last === "A") result[day] = { status: "ABSENT" };
    else if (last === "F" || last === "OFF") result[day] = { status: "WEEKLY_OFF" };
    else {
      const hours = Number(last.replace(",", "."));
      if (Number.isFinite(hours) && hours > 0 && hours <= 24) result[day] = { status: "PRESENT", hours };
    }
  }
  return result;
}
