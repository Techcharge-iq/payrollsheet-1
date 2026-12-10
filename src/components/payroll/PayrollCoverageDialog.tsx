import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { fmt, monthLabel, type Employee } from "@/lib/payroll";
import type { CoverageResult, CoverageRow, CoverageStatus } from "@/lib/payroll-coverage";
import { btnOutline, card } from "./ui";

const BADGE: Record<CoverageStatus, { text: string; cls: string }> = {
  missing: { text: "Missing from payroll", cls: "bg-danger/15 text-danger" },
  hours_differ: { text: "Hours differ", cls: "bg-warn/15 text-warn" },
  covered: { text: "Matched", cls: "bg-money/15 text-money" },
  no_attendance: { text: "No daily attendance", cls: "bg-muted text-muted-foreground" },
};

function note(row: CoverageRow, employee: Employee | undefined) {
  if (row.status === "missing") {
    if (!employee) return "No employee record with this ID";
    if (employee.status !== "Active") return `Employee status is ${employee.status}, so payroll leaves them out`;
    return "Has attendance but no payroll line this month";
  }
  if (row.status === "hours_differ") {
    return row.difference < 0
      ? `Payroll is ${fmt(Math.abs(row.difference))} h short of attendance`
      : `Payroll is ${fmt(row.difference)} h above attendance`;
  }
  if (row.status === "no_attendance") return "Monthly hours entered without daily attendance";
  return row.inPreview ? "Included in this preview" : "";
}

export function PayrollCoverageDialog({
  month,
  site,
  result,
  employees,
  includesPreview,
  onClose,
}: {
  month: string;
  site: string;
  result: CoverageResult;
  employees: Employee[];
  includesPreview: boolean;
  onClose: () => void;
}) {
  const [issuesOnly, setIssuesOnly] = useState(true);
  const issues = result.missing + result.hoursDiffer;
  const rows = useMemo(
    () =>
      issuesOnly
        ? result.rows.filter((row) => row.status === "missing" || row.status === "hours_differ")
        : result.rows,
    [issuesOnly, result.rows],
  );
  const chip = (label: string, value: number, cls: string) => (
    <div className={`rounded-lg px-3 py-2 ${cls}`}>
      <div className="text-lg font-extrabold leading-none">{value}</div>
      <div className="text-[11px] font-semibold">{label}</div>
    </div>
  );
  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 p-3"
      onClick={onClose}
      data-testid="payroll-coverage"
    >
      <div
        role="dialog"
        aria-label="Attendance and payroll comparison"
        className={card + " flex max-h-[90vh] w-full max-w-4xl flex-col p-4"}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold text-navy">Attendance vs payroll</h3>
            <p className="text-xs text-muted-foreground">
              {monthLabel(month)} · {site || "All sites"} ·{" "}
              {includesPreview ? "saved batches plus this preview" : "saved batches"} · hours are
              month totals across all sites
            </p>
          </div>
          <button onClick={onClose} className={btnOutline} aria-label="Close comparison">
            <X size={15} />
          </button>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {chip("Missing from payroll", result.missing, "bg-danger/10 text-danger")}
          {chip("Hours differ", result.hoursDiffer, "bg-warn/10 text-warn")}
          {chip("Matched", result.covered, "bg-money/10 text-money")}
          {chip("No daily attendance", result.noAttendance, "bg-muted text-muted-foreground")}
        </div>
        <label className="mb-2 inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={issuesOnly}
            onChange={(event) => setIssuesOnly(event.target.checked)}
          />
          Show only workers to check ({issues})
        </label>
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
          {rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {result.rows.length === 0
                ? "No attendance or payroll found for this month and site."
                : "Every worker with attendance has a payroll line with matching hours."}
            </p>
          ) : (
            <table className="w-full min-w-[720px] text-xs">
              <thead className="sticky top-0 bg-navy-soft">
                <tr className="text-left text-[10px] font-bold uppercase text-muted-foreground">
                  <th className="px-2 py-2">Employee</th>
                  <th className="px-2 py-2 text-right">Attendance h</th>
                  <th className="px-2 py-2 text-right">Days</th>
                  <th className="px-2 py-2">Worked at</th>
                  <th className="px-2 py-2 text-right">Payroll h</th>
                  <th className="px-2 py-2">Payroll batch</th>
                  <th className="px-2 py-2">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const employee = employees.find((item) => item.id === row.employeeId);
                  const detail = note(row, employee);
                  return (
                    <tr key={row.employeeId} className="border-t border-border align-top">
                      <td className="px-2 py-2">
                        <div className="font-semibold">{employee?.name ?? `Employee ${row.employeeId}`}</div>
                        <div className="text-[10px] text-muted-foreground">ID {row.employeeId}</div>
                      </td>
                      <td className="px-2 py-2 text-right">{fmt(row.attendanceHours)}</td>
                      <td className="px-2 py-2 text-right">{row.daysWorked}</td>
                      <td className="px-2 py-2">{row.sites.join(", ") || "—"}</td>
                      <td className="px-2 py-2 text-right">{fmt(row.payrollHours)}</td>
                      <td className="px-2 py-2">
                        {[...row.batches, ...(row.inPreview ? ["This preview"] : [])].join(", ") || "—"}
                      </td>
                      <td className="px-2 py-2">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${BADGE[row.status].cls}`}>
                          {BADGE[row.status].text}
                        </span>
                        {detail && <div className="mt-1 text-[10px] text-muted-foreground">{detail}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="mt-3 flex justify-end">
          <button onClick={onClose} className={btnOutline}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
