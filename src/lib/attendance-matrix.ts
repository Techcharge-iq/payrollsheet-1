/**
 * Monthly attendance matrix format parser.
 *
 * Header row: "Name of staff" | "Trade" | 1 | 2 | ... | 31 | "Total Hours"
 * Cell values:
 *   "A"       → ABSENT
 *   "F"       → WEEKLY_OFF (Friday)
 *   "H"/"HD"  → HALF_DAY
 *   "L"       → LEAVE
 *   "PH"/"HOLIDAY" → HOLIDAY
 *   numeric   → PRESENT (worked hours), 0 → ABSENT
 *   "T"       → transfer (no record; attendance is recorded at the destination site)
 *   blank     → no record generated (not-joined leading / left trailing / gap)
 */

import type { AttendanceReviewCollector } from "./attendance-review-types";
import type { AttendanceImportEmployee, AttendanceImportRecord, AttendanceImportStatus } from "./attendance-import";

export type { AttendanceImportEmployee, AttendanceImportRecord, AttendanceImportStatus };

export interface MatrixDefaults {
  site?: string;
  foreman?: string;
}

function normalized(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const NAME_HEADERS = ["nameofstaff", "workername", "employeename", "name", "employee", "staffname"];
const ID_HEADERS = ["workerid", "employeeid", "empid", "databaseid", "id"];
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** An illustrative monthly CSV, not attendance for a real employee. */
export function attendanceMatrixTemplate(month: string, defaults: MatrixDefaults = {}): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Select a valid attendance month.");
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthNumber = Number(monthText);
  const monthName = MONTH_NAMES[monthNumber - 1];
  if (!monthName) throw new Error("Select a valid attendance month.");
  const label = monthName[0]?.toUpperCase() + monthName.slice(1);
  const days = Array.from({ length: new Date(Date.UTC(year, monthNumber, 0)).getUTCDate() }, (_, index) => index + 1);
  let absentExample = false;
  const sample = days.map((day) => {
    if (day === days.length) return "-";
    if (day === days.length - 1) return "";
    if (new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay() === 5) return "F";
    if (!absentExample) {
      absentExample = true;
      return "A";
    }
    return "8";
  });
  const rows: string[][] = [];
  if (defaults.site?.trim()) rows.push(["Project", defaults.site.trim()]);
  if (defaults.foreman?.trim()) rows.push(["Foreman", defaults.foreman.trim()]);
  rows.push(
    ["S. No.", "Worker Name", "Trade", "Worker ID", ...days.map((day) => `${day}-${label}`)],
    ["1", "Sample Worker - replace with existing employee", "Sample Trade", "REPLACE-WORKER-ID", ...sample],
  );
  return rows.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\r\n") + "\r\n";
}

/** Read plain day numbers, printed day-month labels, or Excel date cells. */
function dayHeader(value: string): { day: number; month?: number; year?: number } | null {
  const text = value.trim();
  if (/^\d{1,2}$/.test(text)) {
    const day = Number(text);
    return day >= 1 && day <= 31 ? { day } : null;
  }
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  if (iso) return { day: Number(iso[3]), month: Number(iso[2]), year: Number(iso[1]) };
  const dated = text.match(/^(\d{1,2})[-/\s]+([a-z]+)(?:[-/\s]+(\d{2}|\d{4}))?$/i);
  if (!dated) return null;
  const month = MONTH_NAMES.indexOf((dated[2] ?? "").toLowerCase().slice(0, 3)) + 1;
  const day = Number(dated[1]);
  if (!month || day < 1 || day > 31) return null;
  if (!dated[3]) return { day, month };
  const year = Number(dated[3]);
  return { day, month, year: year < 100 ? 2000 + year : year };
}

function sheetMetadata(rows: string[][], labels: string[]): string {
  const values = rows.flatMap((row) => row.flatMap((cell, index) => {
    const match = cell.trim().match(/^([^:]+)\s*:\s*(.*)$/);
    const label = normalized(match?.[1] ?? cell);
    if (!labels.includes(label)) return [];
    const value = (match?.[2] || row.slice(index + 1).find((next) => next.trim()) || "").trim();
    return value ? [value] : [];
  }));
  const unique = [...new Set(values)];
  if (unique.length > 1) throw new Error(`The sheet has conflicting ${labels[0]} values. Set an import default.`);
  return unique[0] ?? "";
}

/** A name/ID column and at least one week of dated or numbered day columns. */
export function isMatrixHeader(row: string[]): boolean {
  if (!row.some((cell) => [...NAME_HEADERS, ...ID_HEADERS].includes(normalized(cell)))) return false;
  const dayCount = row.filter((cell) => dayHeader(cell) !== null).length;
  return dayCount >= 7; // at least one full week of day columns must be present
}

/** Days in a given YYYY-MM month. */
function daysInMonth(year: number, month: number): number {
  // month is 1-based; Date constructor with day=0 gives last day of prior month
  return new Date(year, month, 0).getDate();
}

/** Parse the raw 2-D cell grid as a monthly matrix and return attendance records. */
export function recordsFromMatrix(
  rawRows: string[][],
  employees: AttendanceImportEmployee[],
  month: string, // YYYY-MM
  defaults: MatrixDefaults = {},
  review?: AttendanceReviewCollector,
): AttendanceImportRecord[] {
  // Find the header row
  const headerRowIndex = rawRows.findIndex(isMatrixHeader);
  if (headerRowIndex < 0) {
    throw new Error(
      'The matrix sheet must have an employee name or ID header and day columns such as 1 or 1-Nov.',
    );
  }

  const rawHeader = rawRows[headerRowIndex];
  if (!rawHeader) throw new Error("The matrix header is missing.");
  const headerRow = rawHeader.map((c) => c.trim());
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Select a valid attendance month.");
  const parts = month.split("-");
  const year = Number(parts[0]);
  const monthNum = Number(parts[1]);
  const maxDay = daysInMonth(year, monthNum);

  // Map column index → day number (1-based) for valid day columns within this month
  const reportSheetIssue = (message: string) => {
    if (!review) throw new Error(message);
    review.issues.push({ rowNumber: headerRowIndex + 1, kind: "sheet", message });
  };
  const dayCols = new Map<number, number>(); // colIdx → day
  headerRow.forEach((cell, colIdx) => {
    const parsed = dayHeader(cell);
    if (!parsed) return;
    if ((parsed.month !== undefined && parsed.month !== monthNum) ||
        (parsed.year !== undefined && parsed.year !== year)) {
      reportSheetIssue(`Day column "${cell}" does not match the selected month (${month}).`);
      return;
    }
    if (parsed.day < 1 || parsed.day > maxDay) {
      reportSheetIssue(`Day column "${cell}" is not a valid date for ${month}.`);
      return;
    }
    if ([...dayCols.values()].includes(parsed.day)) {
      reportSheetIssue(`The matrix contains duplicate columns for day ${parsed.day}.`);
      return;
    }
    dayCols.set(colIdx, parsed.day);
  });

  if (dayCols.size === 0) {
    reportSheetIssue(`The matrix header has no valid day columns for ${month} (expected 1–${maxDay}).`);
  }

  // Find name column
  const nameColIdx = headerRow.findIndex(
    (c) => NAME_HEADERS.includes(normalized(c)),
  );
  const idColIdx = headerRow.findIndex((c) => ID_HEADERS.includes(normalized(c)));

  const metadataRows = rawRows.slice(0, headerRowIndex);
  const metadata = (labels: string[]) => {
    try { return sheetMetadata(metadataRows, labels); }
    catch (error) { reportSheetIssue(error instanceof Error ? error.message : "Invalid sheet metadata."); return ""; }
  };
  const site = defaults.site?.trim() || metadata(["project", "site"]);
  const foreman = defaults.foreman?.trim() || metadata(["foreman", "supervisor"]);
  if (!site || !foreman) reportSheetIssue("Site and foreman are required. Set import defaults or include Project and Foreman in the sheet header.");

  const records: AttendanceImportRecord[] = [];
  const seen = new Set<string>(); // `${empId}:${date}`

  // Sort day columns by day number for deterministic processing
  const daySortedCols = [...dayCols.entries()].sort((a, b) => a[1] - b[1]); // [colIdx, day]

  const dataRows = rawRows.slice(headerRowIndex + 1);
  for (let rowIdx = 0; rowIdx < dataRows.length; rowIdx++) {
    const sourceRow = dataRows[rowIdx];
    if (!sourceRow) continue;
    const rowNumber = headerRowIndex + rowIdx + 2;
    const row = sourceRow.map((cell, index) => review?.choices.cells[`${rowNumber}:${index}`] ?? cell);
    const rawName = (row[nameColIdx] ?? "").trim();
    const identifier = (row[idColIdx] ?? "").trim();
    if (!rawName && !identifier) continue;

    // Skip obvious totals/summary rows
    const lowerName = rawName.toLowerCase();
    if (lowerName === "total" || lowerName === "totals" || lowerName === "grand total") continue;

    // Match employee by name (case-insensitive)
    const idMatches = identifier ? employees.filter((e) =>
      [String(e.id), e.id_number?.trim()].includes(identifier)) : [];
    const empMatches = idMatches.length ? idMatches : employees.filter(
      (e) => Boolean(rawName && normalized(e.name) === normalized(rawName)),
    );
    const lineLabel = `Matrix row ${rowNumber}`;
    const selectedId = review?.choices.matches[rowNumber];
    const matches = selectedId !== undefined ? employees.filter((employee) => employee.id === selectedId) : empMatches;
    const employee = matches.length === 1 ? matches[0] : undefined;
    review?.rows.push({ rowNumber, name: rawName, identifier, trade: row[headerRow.findIndex((cell) => normalized(cell) === "trade")] ?? "", ...(employee ? { employeeId: employee.id } : {}) });
    if (review?.choices.skippedRows.includes(rowNumber)) continue;
    if (!employee) {
      const message = matches.length > 1
        ? `${lineLabel}: employee "${identifier || rawName}" matches more than one employee. Use a unique Worker ID.`
        : `${lineLabel}: employee "${identifier || rawName}" does not match any known employee. Check Worker ID or Worker Name against existing employees.`;
      if (!review) throw new Error(message);
      review.issues.push({ rowNumber, kind: "employee", message });
    }

    // Determine the first and last non-blank day to identify leading/trailing blanks
    let firstNonBlank = Infinity;
    let lastNonBlank = -Infinity;
    for (const [colIdx, day] of daySortedCols) {
      const raw = (row[colIdx] ?? "").trim();
      if (raw !== "") {
        if (day < firstNonBlank) firstNonBlank = day;
        if (day > lastNonBlank) lastNonBlank = day;
      }
    }

    // If no non-blank cell at all, skip this employee row entirely
    if (firstNonBlank === Infinity) continue;

    for (const [colIdx, day] of daySortedCols) {
      const raw = (row[colIdx] ?? "").trim();

      // Blank cells at any position (before first, after last, or between) are skipped — no record
      if (raw === "") continue;

      const upper = raw.toUpperCase();
      let status: AttendanceImportStatus;
      let workedHours = 0;

      if (upper === "T" || upper === "-" || upper === "--" || upper === "—") continue;
      if (upper === "A") {
        status = "ABSENT";
      } else if (["F", "FRI", "O", "OFF"].includes(upper)) {
        status = "WEEKLY_OFF";
      } else if (upper === "H" || upper === "HD") {
        status = "HALF_DAY";
        workedHours = 4;
      } else if (upper === "L") {
        status = "LEAVE";
      } else if (upper === "PH" || upper === "HOLIDAY") {
        status = "HOLIDAY";
      } else {
        const numeric = Number(raw);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > 24) {
          const message = `${lineLabel}, day ${day}: cell "${raw}" is not a recognised value (T for transfer, A, F/FRI, O/OFF, H, HD, L, PH, numeric hours 0-24, or blank).`;
          if (!review) throw new Error(message);
          review.issues.push({ rowNumber, kind: "data", message, columnIndex: colIdx, value: raw });
          continue;
        }
        status = numeric > 0 ? "PRESENT" : "ABSENT";
        workedHours = numeric;
      }

      const paddedDay = String(day).padStart(2, "0");
      const workDate = `${month}-${paddedDay}`;
      if (!employee) continue;
      const key = `${employee.id}:${workDate}`;
      if (seen.has(key)) {
        const message = `${lineLabel}: this employee has more than one entry for ${workDate}. Rematch or skip the duplicate row.`;
        if (!review) throw new Error(message);
        review.issues.push({ rowNumber, kind: "data", message });
        continue;
      }
      seen.add(key);

      let inTime: string | null = null;
      let outTime: string | null = null;
      if ((status === "PRESENT" || status === "HALF_DAY") && workedHours > 0) {
        inTime = "06:00";
        const outMinutes = 360 + Math.round(workedHours * 60);
        outTime = `${String(Math.floor(outMinutes / 60)).padStart(2, "0")}:${String(outMinutes % 60).padStart(2, "0")}`;
      }

      records.push({
        employeeId: employee.id,
        employeeName: employee.name,
        workDate,
        site,
        foreman,
        status,
        inTime,
        outTime,
        breakHours: 0,
        overtimeHours: 0,
      });
    }
  }

  if (records.length === 0 && !review) {
    throw new Error(
      "The matrix sheet contained no attendance records. " +
      "Check that employee names match and day columns contain values.",
    );
  }
  return records;
}
