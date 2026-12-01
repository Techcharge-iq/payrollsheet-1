import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { advanceOutstanding, currentAdvanceEntryBalance, type AdvanceTx, type PayrollBatch } from "../payroll";
import { assertPayrollDeductionLimits } from "../payroll-deduction-guard";
import { remainingAdvanceForBatch } from "../multi-site-payroll";

const advances = [
  { employee_id: 393, date: "2026-10-01", amount: 100 },
  { employee_id: 393, date: "2026-12-01", amount: 40 },
  { employee_id: 393, date: "2026-12-02", amount: 900 },
] as AdvanceTx[];
const batch: PayrollBatch = { id: "nov", month: "2026-11", site: "Sumail Hospital", foreman: "Samir", status: "DRAFT", lines: [] };

describe("advance balance through today for earlier salary periods", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T19:37:00Z")); });
  afterEach(() => vi.useRealTimers());
  it("includes an advance after November ended but excludes advances after today", () => {
    expect(advanceOutstanding(393, [batch], advances, "2026-12-01")).toBe(140);
  });
  it("subtracts recovery from every recorded month without clamping away recovery offsets", () => {
    expect(currentAdvanceEntryBalance(393, -60, advances, "2026-12-01")).toBe(80);
  });
  it("includes another current-month site's advance while reserving its recovery", () => {
    const other = { ...batch, id: "other", site: "Adam", lines: [{ employee_id: 393, prev_advance: 20, new_advance: 50, paid: 0 }] } as PayrollBatch;
    expect(remainingAdvanceForBatch([batch, other], 393, "2026-11", "nov", 140)).toBe(170);
  });
  it("allows November to recover the full 140 OMR balance including December 1 issuance", () => {
    const row = { batch_id: "nov", employee_id: 393, food_deduction: 0, prev_advance: 140, new_advance: 0, gross_pay: 200, other_deduction: 0 };
    expect(() => assertPayrollDeductionLimits([row], [batch], advances.filter((advance) => advance.date <= "2026-12-01"), [], new Map())).not.toThrow();
  });
  it("reserves later-month recoveries so earlier slips cannot deduct the same balance twice", () => {
    const later = { ...batch, id: "dec", month: "2026-12", lines: [{ employee_id: 393, prev_advance: 60, new_advance: 0, paid: 0 }] } as PayrollBatch;
    const row = { batch_id: "nov", employee_id: 393, food_deduction: 0, prev_advance: 81, new_advance: 0, gross_pay: 200, other_deduction: 0 };
    expect(advanceOutstanding(393, [batch, later], advances, "2026-12-01")).toBe(80);
    expect(() => assertPayrollDeductionLimits([row], [batch, later], advances.filter((advance) => advance.date <= "2026-12-01"), [], new Map())).toThrow("remaining balance");
  });
});