/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { classifyActionProbe, classifyTableProbe, type ProbeState } from "@/lib/schema-probe";

export const releasePayrollForemanFund = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      payroll_batch_id: z.string().uuid(),
      foreman_user_id: z.string().uuid(),
      transfer_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      amount: z.number().positive().max(10000000),
      reference: z.string().max(200).optional(),
      notes: z.string().max(2000).optional(),
      idempotency_key: z.string().min(8).max(200),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const authDb = context.supabase as SupabaseClient<any>;
    const { data: profile, error } = await authDb
      .from("users")
      .select("role,is_active")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error || !profile?.is_active || !["admin", "hr"].includes(profile.role)) {
      throw new Error("Only admin or HR can release foreman funds.");
    }
    const { data: fundId, error: rpcError } = await authDb.rpc(
      "release_payroll_foreman_fund",
      {
        p_batch_id: data.payroll_batch_id,
        p_foreman_user_id: data.foreman_user_id,
        p_transfer_date: data.transfer_date,
        p_amount: data.amount,
        p_reference: data.reference ?? "",
        p_notes: data.notes ?? "",
        p_idempotency_key: data.idempotency_key,
      },
    );
    if (rpcError) throw new Error(rpcError.message || "Could not release foreman funds.");
    return { fundId };
  });

export const confirmPayrollForemanDistribution = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      fund_id: z.string().uuid(),
      payroll_line_id: z.string().uuid(),
      employee_id: z.number().int().positive(),
      distributed_amount: z.number().positive().max(10000000),
      distribution_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      confirmation_reference: z.string().max(200).optional(),
      notes: z.string().max(2000).optional(),
      idempotency_key: z.string().min(8).max(200),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const authDb = context.supabase as SupabaseClient<any>;
    const { data: profile, error } = await authDb
      .from("users")
      .select("role,is_active")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (
      error ||
      !profile?.is_active ||
      !["admin", "hr", "manager", "foreman"].includes(profile.role)
    ) {
      throw new Error("You cannot confirm foreman distributions.");
    }
    const { data: distributionId, error: rpcError } = await authDb.rpc(
      "confirm_payroll_foreman_distribution",
      {
        p_fund_id: data.fund_id,
        p_payroll_line_id: data.payroll_line_id,
        p_employee_id: data.employee_id,
        p_distributed_amount: data.distributed_amount,
        p_distribution_date: data.distribution_date,
        p_confirmation_reference: data.confirmation_reference ?? "",
        p_notes: data.notes ?? "",
        p_idempotency_key: data.idempotency_key,
      },
    );
    if (rpcError) throw new Error(rpcError.message || "Could not confirm distribution.");
    return { distributionId };
  });

/* ---------------- Administrator corrections and setup check ---------------- */

const SETUP_FILE = "fix-foreman-funds.sql";
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function requireFundAdmin(db: SupabaseClient<any>, userId: string, action: string) {
  const { data: profile, error } = await db
    .from("users")
    .select("role,is_active")
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !profile?.is_active || profile.role !== "admin") {
    throw new Error(`Only an administrator can ${action}.`);
  }
}

async function callFundAction(db: SupabaseClient<any>, name: string, args: Record<string, unknown>, fallback: string) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (classifyActionProbe(error) === "missing") {
      throw new Error(
        `This action is not set up in the payroll database yet. An administrator needs to run ${SETUP_FILE} (see Diagnostics → Foreman Funds setup).`,
      );
    }
    throw new Error(error.message || fallback);
  }
  return data as string;
}

export const updatePayrollForemanFund = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      fund_id: z.string().uuid(),
      foreman_user_id: z.string().uuid(),
      transfer_date: DATE,
      amount: z.number().positive().max(10000000),
      reference: z.string().max(200).optional(),
      notes: z.string().max(2000).optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase as SupabaseClient<any>;
    await requireFundAdmin(db, context.userId, "edit a foreman payment");
    const id = await callFundAction(db, "update_payroll_foreman_fund", {
      p_fund_id: data.fund_id,
      p_foreman_user_id: data.foreman_user_id,
      p_transfer_date: data.transfer_date,
      p_amount: data.amount,
      p_reference: data.reference ?? "",
      p_notes: data.notes ?? "",
    }, "Could not update the foreman payment.");
    return { id };
  });

export const deletePayrollForemanFund = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ fund_id: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase as SupabaseClient<any>;
    await requireFundAdmin(db, context.userId, "delete a foreman payment");
    const id = await callFundAction(db, "delete_payroll_foreman_fund", {
      p_fund_id: data.fund_id,
      p_reason: data.reason,
    }, "Could not delete the foreman payment.");
    return { id };
  });

export const updatePayrollForemanDistribution = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      distribution_id: z.string().uuid(),
      distributed_amount: z.number().positive().max(10000000),
      distribution_date: DATE,
      confirmation_reference: z.string().max(200).optional(),
      notes: z.string().max(2000).optional(),
      reason: z.string().trim().max(500).optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase as SupabaseClient<any>;
    await requireFundAdmin(db, context.userId, "edit a foreman employee payment");
    const id = await callFundAction(db, "update_payroll_foreman_distribution", {
      p_distribution_id: data.distribution_id,
      p_distributed_amount: data.distributed_amount,
      p_distribution_date: data.distribution_date,
      p_confirmation_reference: data.confirmation_reference ?? "",
      p_notes: data.notes ?? "",
      p_reason: data.reason ?? "",
    }, "Could not update the employee payment.");
    return { id };
  });

export const reversePayrollForemanDistribution = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ distribution_id: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase as SupabaseClient<any>;
    await requireFundAdmin(db, context.userId, "delete a foreman employee payment");
    const id = await callFundAction(db, "reverse_payroll_foreman_distribution", {
      p_distribution_id: data.distribution_id,
      p_reason: data.reason,
    }, "Could not delete the employee payment.");
    return { id };
  });

export interface ForemanFundSetupItem {
  label: string;
  kind: "table" | "action";
  state: ProbeState;
  detail: string;
}

// Called with real parameter names and empty values: every action rejects these before writing.
const SETUP_ACTIONS: Array<{ name: string; label: string; args: Record<string, null> }> = [
  { name: "release_payroll_foreman_fund", label: "Release a fund to a foreman",
    args: { p_batch_id: null, p_foreman_user_id: null, p_transfer_date: null, p_amount: null, p_reference: null, p_notes: null, p_idempotency_key: null } },
  { name: "confirm_payroll_foreman_distribution", label: "Confirm a foreman's payment to an employee",
    args: { p_fund_id: null, p_payroll_line_id: null, p_employee_id: null, p_distributed_amount: null, p_distribution_date: null, p_confirmation_reference: null, p_notes: null, p_idempotency_key: null } },
  { name: "update_payroll_foreman_fund", label: "Edit a foreman payment",
    args: { p_fund_id: null, p_foreman_user_id: null, p_transfer_date: null, p_amount: null, p_reference: null, p_notes: null } },
  { name: "delete_payroll_foreman_fund", label: "Delete a foreman payment",
    args: { p_fund_id: null, p_reason: null } },
  { name: "update_payroll_foreman_distribution", label: "Edit an employee payment",
    args: { p_distribution_id: null, p_distributed_amount: null, p_distribution_date: null, p_confirmation_reference: null, p_notes: null, p_reason: null } },
  { name: "reverse_payroll_foreman_distribution", label: "Delete an employee payment",
    args: { p_distribution_id: null, p_reason: null } },
];

const SETUP_TABLES = [
  { name: "payroll_payment_transactions", label: "Payment records (needed first)" },
  { name: "payroll_foreman_funds", label: "Foreman fund records" },
  { name: "payroll_foreman_distributions", label: "Foreman employee payment records" },
];

const STATE_TEXT: Record<ProbeState, string> = {
  found: "Available",
  missing: "Not found in the payroll database",
  no_access: "Found, but this account is not allowed to use it",
  unknown: "Could not be checked",
};

export const checkForemanFundSetup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = context.supabase as SupabaseClient<any>;
    await requireFundAdmin(db, context.userId, "check the Foreman Funds setup");
    const items: ForemanFundSetupItem[] = [];
    for (const table of SETUP_TABLES) {
      const { error } = await db.from(table.name).select("id").limit(0);
      const state = classifyTableProbe(error);
      items.push({ label: table.label, kind: "table", state,
        detail: state === "unknown" ? `${STATE_TEXT[state]}: ${error?.message ?? ""}` : STATE_TEXT[state] });
    }
    for (const action of SETUP_ACTIONS) {
      const { error } = await db.rpc(action.name, action.args);
      const state = classifyActionProbe(error);
      items.push({ label: action.label, kind: "action", state,
        detail: state === "unknown" ? `${STATE_TEXT[state]}: ${error?.message ?? ""}` : STATE_TEXT[state] });
    }
    return {
      items,
      ready: items.every((item) => item.state === "found"),
      prerequisiteMissing: items[0]?.state === "missing",
      setupFile: SETUP_FILE,
      checkedAt: new Date().toISOString(),
    };
  });
