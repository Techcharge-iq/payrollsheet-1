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

import {
  foremanFundDeleteBlock,
  validateForemanDistributionEdit,
  validateForemanFundEdit,
} from "../foreman-funds";

describe("administrator corrections to foreman payments", () => {
  it("keeps an edited fund at or above what employees already received", () => {
    expect(validateForemanFundEdit(250, 250)).toBeNull();
    expect(validateForemanFundEdit(200, 250)).toMatch(/cannot be less than/);
    expect(validateForemanFundEdit(0, 0)).toMatch(/greater than zero/);
  });

  it("blocks deleting a fund that still has confirmed employee payments", () => {
    expect(foremanFundDeleteBlock(0)).toBeNull();
    expect(foremanFundDeleteBlock(2)).toMatch(/Delete those employee payments first/);
  });

  it("checks an edited employee payment against the fund and salary without counting itself", () => {
    const state = { fundAmount: 500, fundDistributed: 100, employeeNet: 300, employeePaid: 100, currentAmount: 100 };
    expect(validateForemanDistributionEdit(state, 250)).toBeNull();
    expect(validateForemanDistributionEdit(state, 400)).toMatch(/remaining salary/);
    expect(validateForemanDistributionEdit({ ...state, employeeNet: 900 }, 600)).toMatch(/remaining foreman fund/);
  });
});
