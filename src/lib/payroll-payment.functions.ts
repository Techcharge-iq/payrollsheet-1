/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface PayrollPaymentInput {
  payroll_line_id: string;
  employee_id: number;
  amount: number;
  expected_paid: number;
  payment_date: string;
  payment_method: "CASH" | "BANK" | "CHEQUE" | "TRANSFER" | "OTHER";
  reference_number?: string;
  notes?: string;
}

const paymentSchema = z.object({
  payroll_line_id: z.string().uuid(),
  employee_id: z.number().int().positive(),
  amount: z.number().positive().max(1000000),
  expected_paid: z.number().nonnegative().max(1000000),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  payment_method: z.enum(["CASH", "BANK", "CHEQUE", "TRANSFER", "OTHER"]),
  reference_number: z.string().max(100).optional(),
  notes: z.string().max(2000).optional(),
});

export const recordPayrollPayments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        payments: z.array(paymentSchema).min(1).max(1000),
        idempotencyKey: z.string().min(8).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const authDb = context.supabase as SupabaseClient<any>;
    const { data: profile, error } = await authDb
      .from("users")
      .select("role,is_active")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("Could not verify payroll payment permission.");
    if (!profile?.is_active || !["admin", "hr", "manager"].includes(profile.role)) {
      throw new Error("You do not have permission to record payroll payments.");
    }
    if (profile.role === "manager") {
      const lineIds = [...new Set(data.payments.map((payment) => payment.payroll_line_id))];
      const { data: lines, error: linesError } = await authDb
        .from("payroll_lines")
        .select("id,batch_id,employee_id")
        .in("id", lineIds);
      if (linesError || !lines || lines.length !== lineIds.length) {
        throw new Error("Could not verify payroll allocation site access.");
      }
      const batchIds = [...new Set(lines.map((line: any) => line.batch_id))];
      const { data: batches, error: batchesError } = await authDb
        .from("payroll_batches")
        .select("id,project_id")
        .in("id", batchIds);
      if (batchesError || !batches) throw new Error("Could not verify payroll batch site access.");
      const batchById = new Map(batches.map((batch: any) => [batch.id, batch]));
      for (const line of lines as any[]) {
        const payment = data.payments.find((item) => item.payroll_line_id === line.id);
        if (!payment || Number(payment.employee_id) !== Number(line.employee_id)) {
          throw new Error("Employee identity does not match the payroll line.");
        }
        const batch = batchById.get(line.batch_id);
        if (!batch?.project_id)
          throw new Error("This payroll batch is not assigned to an authorized site.");
        const { data: allowed, error: accessError } = await authDb.rpc(
          "can_access_employee_project",
          {
            target_employee_id: line.employee_id,
            target_project_id: batch.project_id,
          },
        );
        if (accessError || allowed !== true)
          throw new Error("You do not have permission to pay this employee at this site.");
      }
    }

    const { data: result, error: rpcError } = await authDb.rpc("adjust_approved_payroll_payments", {
      p_payments: data.payments.map((p) => ({ ...p, mode: "ADD" })),
      p_idempotency_key: data.idempotencyKey,
    });
    if (rpcError) {
      throw new Error(rpcError.message || "The payment could not be recorded.");
    }
    return { duplicate: Boolean(result?.duplicate) };
  });

export const correctApprovedPayrollPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        payroll_line_id: z.string().uuid(),
        employee_id: z.number().int().positive(),
        amount: z.number().nonnegative().max(1000000),
        expected_paid: z.number().positive(),
        reason: z.string().trim().min(3).max(2000),
        idempotencyKey: z.string().uuid(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const authDb = context.supabase as SupabaseClient<any>;
    const { data: profile, error } = await authDb
      .from("users")
      .select("role,is_active")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error || !profile?.is_active || !["admin", "hr"].includes(profile.role))
      throw new Error("Only an administrator or payroll accountant can correct payments.");
    const { data: result, error: rpcError } = await authDb.rpc("adjust_approved_payroll_payments", {
      p_payments: [
        {
          payroll_line_id: data.payroll_line_id,
          employee_id: data.employee_id,
          amount: data.amount,
          expected_paid: data.expected_paid,
          mode: "CORRECT",
          notes: data.reason,
        },
      ],
      p_idempotency_key: data.idempotencyKey,
    });
    if (rpcError) throw new Error(rpcError.message || "Could not correct payment.");
    return { duplicate: Boolean(result?.duplicate) };
  });
