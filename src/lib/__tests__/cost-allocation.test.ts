import { describe, expect, it } from "vitest";
import { reconcileEmployeeMonthAllocation } from "../cost-allocation";

describe("consolidated cost allocation reconciliation", () => {
  it("accepts Jafar's 240-hour actual site split", () => {
    expect(reconcileEmployeeMonthAllocation({
      totalHours: 240,
      allocatedHours: 240,
      unallocatedHours: 0,
      grossSalary: 300,
      allocatedGross: 300,
      unallocatedGross: 0,
    })).toBeNull();
  });

  it("accepts unallocated monthly employee-only hours", () => {
    expect(reconcileEmployeeMonthAllocation({
      totalHours: 40,
      allocatedHours: 0,
      unallocatedHours: 40,
      grossSalary: 50,
      allocatedGross: 0,
      unallocatedGross: 50,
    })).toBeNull();
  });

  it("rejects missing reconciliation", () => {
    expect(reconcileEmployeeMonthAllocation({
      totalHours: 240,
      allocatedHours: 235,
      unallocatedHours: 0,
      grossSalary: 300,
      allocatedGross: 295,
      unallocatedGross: 0,
    })).toContain("hours");
  });
});
