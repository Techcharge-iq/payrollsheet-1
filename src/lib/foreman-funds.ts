export interface FundDistributionBalance {
  fundAmount: number;
  distributed: number;
  employeeNet: number;
  employeePaid: number;
  alreadyDistributedToLine: boolean;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function foremanFundRemaining(
  fundAmount: number,
  distributed: number,
): number {
  return roundMoney(Math.max(0, fundAmount - distributed));
}

export function validateForemanFundRelease(amount: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Foreman fund amount must be greater than zero.";
  }
  return null;
}

export function validateForemanDistribution(
  balance: FundDistributionBalance,
  amount: number,
): string | null {
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Distribution amount must be greater than zero.";
  }
  if (balance.alreadyDistributedToLine) {
    return "This payroll line is already confirmed for the same foreman fund.";
  }
  if (amount > foremanFundRemaining(balance.fundAmount, balance.distributed) + 0.0005) {
    return "Distribution exceeds the remaining foreman fund.";
  }
  const employeeRemaining = roundMoney(
    Math.max(0, balance.employeeNet - balance.employeePaid),
  );
  if (amount > employeeRemaining + 0.0005) {
    return "Distribution exceeds the employee remaining salary.";
  }
  return null;
}

/** Admin correction of a released fund: it can never drop below what employees already received from it. */
export function validateForemanFundEdit(amount: number, distributed: number): string | null {
  const invalid = validateForemanFundRelease(amount);
  if (invalid) return invalid;
  if (amount < distributed - 0.0005) {
    return `Fund amount cannot be less than the ${roundMoney(distributed)} already paid to employees from it.`;
  }
  return null;
}

/** A fund can be deleted only while no confirmed employee payment depends on it. */
export function foremanFundDeleteBlock(confirmedDistributions: number): string | null {
  return confirmedDistributions > 0
    ? "Employee payments were confirmed from this fund. Delete those employee payments first."
    : null;
}

/** Admin correction of one employee payment: limits are checked as if the old amount were returned first. */
export function validateForemanDistributionEdit(
  input: {
    fundAmount: number;
    fundDistributed: number;
    employeeNet: number;
    employeePaid: number;
    currentAmount: number;
  },
  amount: number,
): string | null {
  return validateForemanDistribution(
    {
      fundAmount: input.fundAmount,
      distributed: Math.max(0, input.fundDistributed - input.currentAmount),
      employeeNet: input.employeeNet,
      employeePaid: Math.max(0, input.employeePaid - input.currentAmount),
      alreadyDistributedToLine: false,
    },
    amount,
  );
}
