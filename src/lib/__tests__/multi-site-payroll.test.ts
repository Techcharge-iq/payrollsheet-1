import { describe, expect, it } from "vitest";
import { advanceRecoverySite, consolidateEmployeeMonthAttendance, lastActiveSite, proratedFood, resolveEmployeeAssignmentSnapshot, resolvePayrollAssignment, siteAdvanceDeduction, siteDayShare } from "../multi-site-payroll";

const entries = [
  ...Array.from({ length: 15 }, (_, i) => ({ work_date: `2026-10-${String(i + 1).padStart(2, "0")}`, site: "A", status: "PRESENT" })),
  ...Array.from({ length: 15 }, (_, i) => ({ work_date: `2026-10-${String(i + 16).padStart(2, "0")}`, site: "B", status: "PRESENT" })),
];

describe("multi-site payroll", () => {
  it("consolidates Jafar once across his actual work sites", () => {
    const attendance = consolidateEmployeeMonthAttendance([
      { employee_id: 7, work_date: "2026-11-01", status: "PRESENT", regular_hours: 15, overtime_hours: 0, site: "IRIS", project_id: "iris" },
      { employee_id: 7, work_date: "2026-11-02", status: "PRESENT", regular_hours: 100, overtime_hours: 0, site: "T57", project_id: "t57" },
      { employee_id: 7, work_date: "2026-11-03", status: "PRESENT", regular_hours: 125, overtime_hours: 0, site: "Barka", project_id: "barka" },
    ], 7, "2026-11");
    expect(attendance.totalHours).toBe(240);
    expect(attendance.siteBreakdown).toEqual([
      { projectId: "barka", site: "Barka", foreman: "", regularHours: 125, overtimeHours: 0 },
      { projectId: "iris", site: "IRIS", foreman: "", regularHours: 15, overtimeHours: 0 },
      { projectId: "t57", site: "T57", foreman: "", regularHours: 100, overtimeHours: 0 },
    ]);
  });

  it("uses the effective-dated current responsibility site", () => {
    const assignment = resolveEmployeeAssignmentSnapshot([
      { employee_id: 7, site: "Barka", foreman: "Ali", project_id: "barka", foreman_user_id: null, effective_from: "2026-10-01", effective_to: "2026-11-15" },
      { employee_id: 7, site: "T61", foreman: "Salim", project_id: "t61", foreman_user_id: null, effective_from: "2026-11-16", effective_to: null },
    ], 7, "2026-11-20");
    expect(assignment?.project_id).toBe("t61");
  });
  it("keeps a worker with attendance when no assignment is active on the snapshot date", () => {
    const worked = [
      { employee_id: 7, work_date: "2026-10-05", site: "Barka", foreman: "Ali", status: "PRESENT" },
      { employee_id: 7, work_date: "2026-10-20", site: "T61", foreman: "Salim", status: "PRESENT" },
      { employee_id: 7, work_date: "2026-10-25", site: "Barka", foreman: "Ali", status: "ABSENT" },
    ];
    // Never formally assigned: paid at the last site worked.
    expect(resolvePayrollAssignment([], 7, "2026-12-09", "2026-10", worked)).toMatchObject({ site: "T61", foreman: "Salim" });
    // Left before the snapshot date: the assignment that covered the payroll month still counts.
    expect(resolvePayrollAssignment([
      { employee_id: 7, site: "Barka", foreman: "Ali", project_id: "barka", foreman_user_id: null, effective_from: "2026-09-01", effective_to: "2026-10-31" },
    ], 7, "2026-12-09", "2026-10", worked)?.project_id).toBe("barka");
    expect(resolvePayrollAssignment([], 7, "2026-12-09", "2026-10", [])).toBeNull();
  });
  it("prorates food by site days", () => {
    expect(siteDayShare(entries, "A")).toBe(0.5);
    expect(proratedFood(30, siteDayShare(entries, "A"))).toBe(15);
  });
  it("last active site is the latest attendance date", () => {
    expect(lastActiveSite(entries)).toBe("B");
  });
  it("keeps recorded active attendance ahead of deployment fallback", () => {
    expect(advanceRecoverySite("2026-10", entries, [{ site: "A", effective_from: "2026-10-31", effective_to: null }], ["A", "B"])).toBe("B");
  });
  it("selects the final deployment even if it ended before month end", () => {
    const deployments = [
      { site: "A", effective_from: "2026-10-01", effective_to: "2026-10-15" },
      { site: "B", effective_from: "2026-10-16", effective_to: "2026-10-28" },
    ];
    expect(advanceRecoverySite("2026-10", [], deployments, ["A", "B"])).toBe("B");
  });
  it("rejects conflicting same-date deployments instead of arbitrarily choosing a site", () => {
    expect(advanceRecoverySite("2026-10", [], [
      { site: "A", effective_from: "2026-10-01", effective_to: null },
      { site: "B", effective_from: "2026-10-01", effective_to: null },
    ], ["A"])).toBeNull();
  });
  it("ignores previous-month attendance and expired deployments", () => {
    expect(advanceRecoverySite("2026-10", [{ work_date: "2026-09-30", site: "A", status: "PRESENT" }],
      [{ site: "A", effective_from: "2026-09-01", effective_to: "2026-09-30" }], ["B"])).toBe("B");
  });
  it("normalizes a sole monthly batch site without requiring daily records", () => {
    expect(advanceRecoverySite("2026-10", [], [], [" Sumail Hospital ", "sumail hospital"])).toBe("sumail hospital");
  });
  it("earlier transfer site gets zero advance deduction", () => {
    expect(siteAdvanceDeduction({ pendingAdvance: 100, grossSitePay: 300, proratedFood: 15, isLastSite: false })).toBe(0);
  });
  it("caps advance at net earnings and leaves remainder", () => {
    expect(siteAdvanceDeduction({ pendingAdvance: 500, grossSitePay: 300, proratedFood: 15, isLastSite: true })).toBe(285);
    expect(siteAdvanceDeduction({ pendingAdvance: 100, grossSitePay: 300, proratedFood: 15, isLastSite: true })).toBe(100);
  });
});
