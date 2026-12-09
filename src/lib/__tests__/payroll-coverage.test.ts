import { describe, expect, it } from "vitest";
import { comparePayrollCoverage } from "../payroll-coverage";
import type { PayrollBatch, PayrollLine } from "../payroll";

const line = (employee_id: number, hours: number, site?: string): PayrollLine => ({
  employee_id, foreman: "", hours, rate: 1, food_deduction: 0, prev_advance: 0,
  new_advance: 0, other_deduction: 0, net_salary: hours, paid: 0, ...(site ? { site } : {}),
});
const batch = (site: string, lines: PayrollLine[], month = "2026-11"): PayrollBatch => ({
  id: site, month, site, foreman: "", status: "DRAFT", lines,
});
const day = (employee_id: number, date: string, hours: number, site: string, status = "PRESENT") => ({
  employee_id, work_date: `2026-11-${date}`, status, regular_hours: hours, overtime_hours: 0, site,
});

describe("attendance vs payroll comparison", () => {
  it("flags a worker with attendance and no payroll line as missing", () => {
    const result = comparePayrollCoverage({
      month: "2026-11",
      entries: [day(1, "01", 8, "T-59"), day(2, "01", 8, "T-59")],
      batches: [batch("T-59", [line(1, 8)])],
    });
    expect(result.missing).toBe(1);
    expect(result.rows[0]).toMatchObject({ employeeId: 2, status: "missing", attendanceHours: 8 });
    expect(result.covered).toBe(1);
  });

  it("flags different hours and counts absences as not worked", () => {
    const result = comparePayrollCoverage({
      month: "2026-11",
      entries: [day(1, "01", 8, "T-59"), day(1, "02", 8, "T-59"), day(1, "03", 0, "T-59", "ABSENT")],
      batches: [batch("T-59", [line(1, 10)])],
    });
    expect(result.rows[0]).toMatchObject({ status: "hours_differ", difference: -6, daysWorked: 2 });
  });

  it("treats a worker in the unsaved preview as no longer missing", () => {
    const result = comparePayrollCoverage({
      month: "2026-11",
      entries: [day(3, "05", 9, "IRIS")],
      batches: [],
      previewLines: [line(3, 9)],
    });
    expect(result.missing).toBe(0);
    expect(result.rows[0]).toMatchObject({ status: "covered", inPreview: true });
  });

  it("adds up an employee's lines across site batches and ignores other months", () => {
    const result = comparePayrollCoverage({
      month: "2026-11",
      entries: [day(4, "01", 8, "T-59"), day(4, "20", 8, "IRIS"), { ...day(4, "01", 8, "T-59"), work_date: "2026-10-01" }],
      batches: [batch("T-59", [line(4, 8)]), batch("IRIS", [line(4, 8)]), batch("OLD", [line(4, 99)], "2026-10")],
    });
    expect(result.rows[0]).toMatchObject({ status: "covered", payrollHours: 16, attendanceHours: 16 });
  });

  it("narrows to people who worked at the chosen site", () => {
    const result = comparePayrollCoverage({
      month: "2026-11",
      site: "iris",
      entries: [day(5, "01", 8, "T-59"), day(6, "01", 8, "IRIS")],
      batches: [batch("T-59", [line(9, 200)])],
    });
    expect(result.rows.map((row) => row.employeeId)).toEqual([6]);
  });

  it("lists monthly-hours-only payroll without flagging it as missing", () => {
    const result = comparePayrollCoverage({
      month: "2026-11",
      entries: [],
      batches: [batch("Sumail Hospital", [line(389, 240)])],
    });
    expect(result.missing).toBe(0);
    expect(result.rows[0]).toMatchObject({ employeeId: 389, status: "no_attendance" });
  });
});
