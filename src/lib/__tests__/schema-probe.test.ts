import { describe, expect, it } from "vitest";
import { classifyActionProbe, classifyTableProbe, hintNamesFunction } from "../schema-probe";

describe("database setup probes", () => {
  it("reports a missing table and a table the account cannot read", () => {
    expect(classifyTableProbe(null)).toBe("found");
    expect(classifyTableProbe({ code: "PGRST205", message: "Could not find the table 'public.payroll_foreman_funds' in the schema cache" })).toBe("missing");
    expect(classifyTableProbe({ code: "42P01", message: 'relation "x" does not exist' })).toBe("missing");
    expect(classifyTableProbe({ code: "42501", message: "permission denied for table payroll_foreman_funds" })).toBe("no_access");
  });

  it("treats only a function-not-found answer as a missing action", () => {
    expect(classifyActionProbe({ code: "PGRST202", message: "Could not find the function public.delete_payroll_foreman_fund(p_fund_id, p_reason) in the schema cache" })).toBe("missing");
    expect(classifyActionProbe({ code: "P0001", message: "A reason is required to delete a foreman payment" })).toBe("found");
    expect(classifyActionProbe({ message: "TypeError: fetch failed" })).toBe("unknown");
  });

  it("does not mistake the error message's own function name for proof it exists", () => {
    const missing = { code: "PGRST202", message: "Could not find the function public.adjust_approved_payroll_payments(__status_probe) in the schema cache", hint: null };
    expect(hintNamesFunction("adjust_approved_payroll_payments", missing)).toBe(false);
    expect(hintNamesFunction("adjust_approved_payroll_payments", { ...missing, hint: "Perhaps you meant to call the function public.adjust_approved_payroll_payments(p_items, p_request_key)" })).toBe(true);
    expect(hintNamesFunction("adjust_approved_payroll_payments", { ...missing, hint: "Perhaps you meant to call the function public.adjust_approved_payroll_payments_v2" })).toBe(false);
  });
});
