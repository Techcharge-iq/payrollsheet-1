/**
 * Multi-site payroll rules (Option A):
 * - Earnings and food deduction are prorated by active attendance days at the site.
 * - Personal advances are recovered only in the batch for the employee's last active
 *   site of the month (latest attendance date), capped so net pay never goes negative.
 */
import { toNum, type PayrollBatch } from "./payroll";

export type SiteEntry = { work_date: string; site: string; status?: string | null };

export interface EmployeeSiteSnapshot {
  employee_id: number;
  site: string;
  foreman: string;
  project_id: string | null;
  foreman_user_id: string | null;
  effective_from: string;
  effective_to: string | null;
}

export interface EmployeeMonthAttendance {
  employeeId: number;
  month: string;
  regularHours: number;
  overtimeHours: number;
  totalHours: number;
  siteBreakdown: Array<{
    projectId: string | null;
    site: string;
    foreman: string;
    regularHours: number;
    overtimeHours: number;
  }>;
}

export function resolveEmployeeAssignmentSnapshot(
  assignments: readonly EmployeeSiteSnapshot[],
  employeeId: number,
  snapshotDate: string,
): EmployeeSiteSnapshot | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshotDate)) {
    throw new Error("Select a valid payroll assignment snapshot date.");
  }
  const matches = assignments
    .filter(
      (assignment) =>
        Number(assignment.employee_id) === employeeId &&
        assignment.effective_from <= snapshotDate &&
        (!assignment.effective_to || assignment.effective_to >= snapshotDate),
    )
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  if (matches.length === 0) return null;

  const latestDate = matches[0]?.effective_from;
  const latest = matches.filter((assignment) => assignment.effective_from === latestDate);
  const identities = new Map(
    latest
      .filter((assignment) => assignment.project_id)
      .map((assignment) => [assignment.project_id, assignment]),
  );
  if (latest.length > 1 && identities.size !== 1) {
    throw new Error(
      `Employee ${employeeId} has ambiguous current-site assignments on ${snapshotDate}.`,
    );
  }
  return latest[0] ?? null;
}

/**
 * Payroll site for an employee who has attendance: the assignment on the snapshot date,
 * then the latest assignment overlapping the payroll month, then the last site worked.
 * Attendance alone is enough to be paid, so a missing assignment record never drops a worker.
 */
export function resolvePayrollAssignment(
  assignments: readonly EmployeeSiteSnapshot[],
  employeeId: number,
  snapshotDate: string,
  month: string,
  entries: ReadonlyArray<{
    employee_id: number;
    work_date: string;
    site: string;
    status?: string | null;
    foreman?: string | null;
    project_id?: string | null;
    foreman_user_id?: string | null;
  }>,
): EmployeeSiteSnapshot | null {
  const snapshot = resolveEmployeeAssignmentSnapshot(assignments, employeeId, snapshotDate);
  if (snapshot) return snapshot;

  const [year = 0, monthNumber = 0] = month.split("-").map(Number);
  const start = `${month}-01`;
  const end = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
  const overlapping = assignments
    .filter(
      (assignment) =>
        Number(assignment.employee_id) === employeeId &&
        assignment.effective_from <= end &&
        (!assignment.effective_to || assignment.effective_to >= start),
    )
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const latest = overlapping.filter(
    (assignment) => assignment.effective_from === overlapping[0]?.effective_from,
  );
  const identities = new Set(
    latest.map((assignment) => assignment.project_id ?? `site:${assignment.site.trim().toLowerCase()}`),
  );
  if (latest[0] && identities.size === 1) return latest[0];

  const worked = entries
    .filter(
      (entry) =>
        entry.employee_id === employeeId &&
        entry.work_date.startsWith(`${month}-`) &&
        entry.site.trim() &&
        (entry.status === "PRESENT" || entry.status === "HALF_DAY"),
    )
    .sort((a, b) => a.work_date.localeCompare(b.work_date))
    .at(-1);
  if (!worked) return null;
  return {
    employee_id: employeeId,
    site: worked.site.trim(),
    foreman: worked.foreman ?? "",
    project_id: worked.project_id ?? null,
    foreman_user_id: worked.foreman_user_id ?? null,
    effective_from: start,
    effective_to: end,
  };
}

export function consolidateEmployeeMonthAttendance(
  entries: ReadonlyArray<{
    employee_id: number;
    work_date: string;
    status?: string | null;
    regular_hours?: number | null;
    overtime_hours?: number | null;
    total_hours?: number | null;
    site?: string | null;
    project_id?: string | null;
    foreman?: string | null;
  }>,
  employeeId: number,
  month: string,
): EmployeeMonthAttendance {
  const siteMap = new Map<
    string,
    { projectId: string | null; site: string; foreman: string; regularHours: number; overtimeHours: number }
  >();
  let regularHours = 0;
  let overtimeHours = 0;

  entries
    .filter((entry) => Number(entry.employee_id) === employeeId && entry.work_date.startsWith(`${month}-`))
    .filter((entry) => entry.status === "PRESENT" || entry.status === "HALF_DAY")
    .forEach((entry) => {
      const regular = Number(entry.regular_hours ?? 0);
      const overtime = Number(entry.overtime_hours ?? 0);
      regularHours += regular;
      overtimeHours += overtime;

      const site = (entry.site ?? "").trim();
      const projectId = entry.project_id?.trim() || null;
      const foreman = (entry.foreman ?? "").trim();
      const key = projectId ? `id:${projectId}` : `name:${site.toLowerCase()}`;
      const existing = siteMap.get(key) ?? {
        projectId,
        site,
        foreman,
        regularHours: 0,
        overtimeHours: 0,
      };
      existing.regularHours += regular;
      existing.overtimeHours += overtime;
      if (!existing.foreman && foreman) existing.foreman = foreman;
      siteMap.set(key, existing);
    });

  return {
    employeeId,
    month,
    regularHours,
    overtimeHours,
    totalHours: regularHours + overtimeHours,
    siteBreakdown: [...siteMap.values()].sort((a, b) => a.site.localeCompare(b.site)),
  };
}

const norm = (v?: string | null) => (v ?? "").trim().toLowerCase();
export const sameSite = (a?: string | null, b?: string | null) => norm(a) === norm(b);

const isActive = (e: SiteEntry) => !e.status || e.status === "PRESENT" || e.status === "HALF_DAY";

/** Share of the month's active attendance days worked at `site` (1 when no site filter). */
export function siteDayShare(entries: SiteEntry[], site: string): number {
  if (!site) return 1;
  const all = new Set(entries.filter(isActive).map((e) => e.work_date));
  if (!all.size) return 1;
  const atSite = new Set(
    entries.filter((e) => isActive(e) && norm(e.site) === norm(site)).map((e) => e.work_date),
  );
  return atSite.size / all.size;
}

/** Site of the latest active attendance date in the period. */
export function lastActiveSite(entries: SiteEntry[]): string | null {
  const active = entries.filter(isActive).sort((a, b) => a.work_date.localeCompare(b.work_date));
  return active.at(-1)?.site.trim() ?? null;
}

/** Monthly-hours payroll: dated deployments, then a single known batch site, fill attendance gaps. */
export function advanceRecoverySite(
  month: string,
  entries: SiteEntry[],
  deployments: Array<{ site: string; effective_from: string; effective_to: string | null }>,
  batchSites: string[],
): string | null {
  const attendanceSite = lastActiveSite(entries.filter((entry) => entry.work_date.startsWith(`${month}-`) && entry.site.trim()));
  if (attendanceSite) return attendanceSite;
  const [year = 0, monthNumber = 0] = month.split("-").map(Number);
  const start = `${month}-01`;
  const end = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
  const overlapping = deployments.filter((deployment) => deployment.site.trim() && deployment.effective_from &&
    deployment.effective_from <= end && (!deployment.effective_to || deployment.effective_to >= start))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  const latest = overlapping[0];
  if (latest) {
    const latestSites = new Map(overlapping.filter((deployment) => deployment.effective_from === latest.effective_from)
      .map((deployment) => [norm(deployment.site), deployment.site.trim()]));
    return latestSites.size === 1 ? latest.site.trim() : null;
  }
  const sites = new Map(batchSites.filter((site) => !["", "multiple sites", "all sites"].includes(norm(site)))
    .map((site) => [norm(site), site.trim()]));
  return sites.size === 1 ? [...sites.values()][0] ?? null : null;
}

/** Prior monthly food is the sum of that month's site lines, not its first line. */
export function priorMonthlyFood(batches: PayrollBatch[], employeeId: number, month: string, fallback: number): number {
  const prior = batches.filter((batch) => batch.month < month && batch.lines.some((line) => Number(line.employee_id) === employeeId));
  const latestMonth = prior.map((batch) => batch.month).sort().at(-1);
  if (!latestMonth) return fallback;
  return Math.round(prior.filter((batch) => batch.month === latestMonth).flatMap((batch) => batch.lines)
    .filter((line) => Number(line.employee_id) === employeeId)
    .reduce((sum, line) => sum + toNum(line.food_deduction), 0) * 1000) / 1000;
}

/** Reserve recoveries from every other site batch, including unpaid drafts. */
export function remainingAdvanceForBatch(batches: PayrollBatch[], employeeId: number | string, month: string, batchId: string | null, opening: number): number {
  const recovered = batches.filter((batch) => batch.month === month && batch.id !== batchId)
    .flatMap((batch) => batch.lines).filter((line) => String(line.employee_id) === String(employeeId))
    .reduce((sum, line) => sum + toNum(line.prev_advance) - toNum(line.new_advance), 0);
  return Math.max(0, Math.round((opening - recovered) * 1000) / 1000);
}

/** Specific-site drafts must not distribute their salary to other transfer sites. */
export function attendanceBelongsToBatch(entry: { site: string; project_id?: string | null }, batch: { site: string; project_id?: string | null }): boolean {
  const site = norm(batch.site);
  if (!site || site === "multiple sites" || site === "all sites") return true;
  if (batch.project_id && entry.project_id) return batch.project_id === entry.project_id;
  return sameSite(entry.site, batch.site);
}

/** Replace only editable draft allocations; retain finalized rows verbatim. */
export function mergeDraftAllocations<T extends { payroll_line_id: string }>(saved: T[], derived: T[], draftLineIds: ReadonlySet<string>): T[] {
  return [
    ...saved.filter((row) => !draftLineIds.has(row.payroll_line_id)),
    ...derived.filter((row) => draftLineIds.has(row.payroll_line_id)),
  ];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function proratedFood(monthlyFood: number, share: number) {
  return round3(monthlyFood * share);
}

/** Advance deduction for a site batch: 0 unless last site; never above net earnings. */
export function siteAdvanceDeduction(input: {
  pendingAdvance: number;
  grossSitePay: number;
  proratedFood: number;
  isLastSite: boolean;
}) {
  if (!input.isLastSite) return 0;
  const room = Math.max(0, input.grossSitePay - input.proratedFood);
  return round3(Math.max(0, Math.min(input.pendingAdvance, room)));
}
