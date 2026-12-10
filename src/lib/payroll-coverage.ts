import { toNum, type PayrollBatch, type PayrollLine } from "./payroll";
import { sameSite } from "./multi-site-payroll";

export type CoverageStatus = "missing" | "hours_differ" | "covered" | "no_attendance";

export interface CoverageEntry {
  employee_id: number;
  work_date: string;
  status?: string | null;
  regular_hours?: number | string | null;
  overtime_hours?: number | string | null;
  site?: string | null;
}

export interface CoverageRow {
  employeeId: number;
  attendanceHours: number;
  daysWorked: number;
  sites: string[];
  payrollHours: number;
  /** Saved batches for the month that already hold a line for this employee. */
  batches: string[];
  inPreview: boolean;
  /** Payroll hours minus attendance hours. */
  difference: number;
  status: CoverageStatus;
}

export interface CoverageResult {
  rows: CoverageRow[];
  missing: number;
  hoursDiffer: number;
  covered: number;
  noAttendance: number;
}

type CoverageBatch = Pick<PayrollBatch, "id" | "month" | "site" | "status" | "lines">;

const round = (value: number) => Math.round(value * 100) / 100;
const ORDER: Record<CoverageStatus, number> = { missing: 0, hours_differ: 1, no_attendance: 2, covered: 3 };

/**
 * Compares worked attendance for a month with payroll lines already saved for that
 * month (plus an optional unsaved preview). Hours are employee-month totals across
 * all sites; `site` only narrows the list to people who worked at that site.
 */
export function comparePayrollCoverage(input: {
  month: string;
  entries: CoverageEntry[];
  batches: CoverageBatch[];
  previewLines?: PayrollLine[];
  site?: string | null;
}): CoverageResult {
  const { month, site } = input;
  const attendance = new Map<number, { hours: number; days: Set<string>; sites: Set<string> }>();
  for (const entry of input.entries) {
    if (!entry.work_date.startsWith(`${month}-`)) continue;
    if (entry.status !== "PRESENT" && entry.status !== "HALF_DAY") continue;
    const id = Number(entry.employee_id);
    const item = attendance.get(id) ?? { hours: 0, days: new Set<string>(), sites: new Set<string>() };
    item.hours += toNum(entry.regular_hours) + toNum(entry.overtime_hours);
    item.days.add(entry.work_date);
    if (entry.site?.trim()) item.sites.add(entry.site.trim());
    attendance.set(id, item);
  }

  const payroll = new Map<number, { hours: number; batches: string[]; atSite: boolean; inPreview: boolean }>();
  const payrollFor = (id: number) => {
    const item = payroll.get(id) ?? { hours: 0, batches: [], atSite: false, inPreview: false };
    payroll.set(id, item);
    return item;
  };
  for (const batch of input.batches) {
    if (batch.month !== month) continue;
    for (const line of batch.lines) {
      if (line.employee_id === "") continue;
      const item = payrollFor(Number(line.employee_id));
      item.hours += toNum(line.hours);
      item.batches.push(`${batch.site || "No site"} (${batch.status})`);
      if (!site || sameSite(batch.site, site) || sameSite(line.site, site)) item.atSite = true;
    }
  }
  for (const line of input.previewLines ?? []) {
    if (line.employee_id === "") continue;
    const item = payrollFor(Number(line.employee_id));
    item.hours += toNum(line.hours);
    item.inPreview = true;
    item.atSite = true;
  }

  const rows: CoverageRow[] = [];
  attendance.forEach((worked, employeeId) => {
    if (site && ![...worked.sites].some((name) => sameSite(name, site))) return;
    const paid = payroll.get(employeeId);
    const attendanceHours = round(worked.hours);
    const payrollHours = round(paid?.hours ?? 0);
    const difference = round(payrollHours - attendanceHours);
    rows.push({
      employeeId,
      attendanceHours,
      daysWorked: worked.days.size,
      sites: [...worked.sites].sort(),
      payrollHours,
      batches: paid?.batches ?? [],
      inPreview: paid?.inPreview ?? false,
      difference,
      status: !paid ? "missing" : Math.abs(difference) > 0.01 ? "hours_differ" : "covered",
    });
  });
  // Payroll without daily attendance is normal for monthly-hours-only sites: listed, not flagged.
  payroll.forEach((paid, employeeId) => {
    if (attendance.has(employeeId) || !paid.atSite) return;
    rows.push({
      employeeId,
      attendanceHours: 0,
      daysWorked: 0,
      sites: [],
      payrollHours: round(paid.hours),
      batches: paid.batches,
      inPreview: paid.inPreview,
      difference: round(paid.hours),
      status: "no_attendance",
    });
  });
  rows.sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.employeeId - b.employeeId);
  const count = (status: CoverageStatus) => rows.filter((row) => row.status === status).length;
  return {
    rows,
    missing: count("missing"),
    hoursDiffer: count("hours_differ"),
    covered: count("covered"),
    noAttendance: count("no_attendance"),
  };
}
