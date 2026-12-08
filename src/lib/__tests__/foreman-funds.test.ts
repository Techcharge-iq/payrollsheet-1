import { describe, expect, it } from "vitest";
import {
  foremanFundRemaining,
  validateForemanDistribution,
  validateForemanFundRelease,
} from "../foreman-funds";

describe("foreman fund accounting", () => {
  it("does not treat a release as an employee payment", () => {
    expect(validateForemanFundRelease(500)).toBeNull();
    expect(foremanFundRemaining(500, 0)).toBe(500);
  });

  it("blocks duplicate line distribution and over-distribution", () => {
    expect(validateForemanDistribution({
      fundAmount: 500,
      distributed: 100,
      employeeNet: 300,
      employeePaid: 50,
      alreadyDistributedToLine: true,
    }, 100)).toBe("This payroll line is already confirmed for the same foreman fund.");
    expect(validateForemanDistribution({
      fundAmount: 500,
      distributed: 450,
      employeeNet: 300,
      employeePaid: 50,
      alreadyDistributedToLine: false,
    }, 100)).toBe("Distribution exceeds the remaining foreman fund.");
  });

  it("blocks an amount above remaining employee salary", () => {
    expect(validateForemanDistribution({
      fundAmount: 500,
      distributed: 100,
      employeeNet: 300,
      employeePaid: 250,
      alreadyDistributedToLine: false,
    }, 51)).toBe("Distribution exceeds the employee remaining salary.");
  });
});
