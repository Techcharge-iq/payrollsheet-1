/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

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
