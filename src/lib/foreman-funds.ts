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
