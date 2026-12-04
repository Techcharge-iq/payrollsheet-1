/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { fetchAllPages } from "@/lib/paged-query";

export type CheckState = "applied" | "missing" | "manual" | "ok" | "issue";

export interface StatusItem {
  section: "migration" | "integrity";
  file?: string;
  label: string;
  state: CheckState;
  detail: string;
}

const ZERO_ID = "00000000-0000-0000-0000-000000000000";

async function columnExists(db: SupabaseClient<any>, table: string, column: string) {
  const { error } = await db.from(table).select(column).limit(0);
  return !error;
}

/** Detects an RPC by name without executing it: wrong params make PostgREST suggest the real signature. */
async function functionExists(db: SupabaseClient<any>, name: string) {
  const { error } = await db.rpc(name, { __status_probe: 1 } as any);
  if (!error) return true;
  const text = `${error.message} ${error.hint ?? ""} ${error.details ?? ""}`;
  return error.code !== "PGRST202" || text.includes(`${name}(`);
}

export const runMigrationStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const user = context.supabase as SupabaseClient<any>;
    const { data: me, error: roleError } = await user
      .from("users")
      .select("role,is_active")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (roleError) throw new Error(`Could not verify administrator access: ${roleError.message}`);
    if (me?.role !== "admin" || !me.is_active)
      throw new Error("Only administrators can check migration status.");

    const admin = (await import("@/integrations/supabase/client.server"))
      .supabaseAdmin as unknown as SupabaseClient<any>;
    const items: StatusItem[] = [];
    const mig = (file: string, label: string, ok: boolean, detail: string) =>
      items.push({ section: "migration", file, label, state: ok ? "applied" : "missing", detail });

    const snapshot = await columnExists(admin, "payroll_batches", "attendance_snapshot");
    mig("fix-payroll-attendance-snapshot.sql", "Saved attendance copy on batches", snapshot,
      snapshot ? "attendance_snapshot column found" : "attendance_snapshot column missing");

    const tsOrder = await columnExists(admin, "timesheets", "sort_order");
    const plOrder = await columnExists(admin, "payroll_lines", "sort_order");
    mig("fix-attendance-site-order.sql", "Saved employee order", tsOrder && plOrder,
      `timesheets.sort_order ${tsOrder ? "found" : "missing"}; payroll_lines.sort_order ${plOrder ? "found" : "missing"}`);

    const ledgerTable = await columnExists(admin, "payroll_payment_requests", "request_key");
    const ledgerFn = await functionExists(admin, "adjust_approved_payroll_payments");
    mig("fix-approved-payroll-payment-adjustments.sql", "Payment top-ups and corrections", ledgerTable && ledgerFn,
      `request table ${ledgerTable ? "found" : "missing"}; adjustment function ${ledgerFn ? "found" : "missing"}`);

    // Safe write probe: updates no rows (impossible id). Permission denied means direct writes are revoked.
    const { error: writeError } = await user.from("payroll_lines").update({ hours: 0 }).eq("id", ZERO_ID);
    const revoked = !!writeError && /permission denied/i.test(writeError.message);
    mig("revoke-direct-payroll-line-writes.sql", "Payroll lines saved only through the app", revoked,
      revoked ? "Direct browser edits are blocked" : "Direct browser edits are still allowed");

    // Constraints and triggers are not visible through the data API.
    items.push({ section: "migration", file: "fix-payroll-unique-per-batch.sql", label: "One line per employee per site batch",
      state: "manual", detail: "Verified by the duplicate checks below; a save error mentioning payroll_lines_unique_emp_month means it is not applied." });
    items.push({ section: "migration", file: "fix-multi-site-cost-allocations.sql", label: "Site-scoped cost allocation",
      state: "manual", detail: "Trigger functions are not visible to the app; confirm in the SQL editor that refresh_payroll_site_allocations was replaced." });

    // Data integrity (read-only)
    const integ = (label: string, ok: boolean, detail: string) =>
      items.push({ section: "integrity", label, state: ok ? "ok" : "issue", detail });
    const batches = await fetchAllPages<any>(() => admin.from("payroll_batches").select("id,site,month,status") as any);
    const lines = await fetchAllPages<any>(() =>
      admin.from("payroll_lines").select("id,batch_id,employee_id,month,paid") as any);
    const byId = new Map(batches.map((b) => [b.id, b]));

    const orphans = lines.filter((l) => !byId.has(l.batch_id));
    integ("Every payroll line belongs to a batch", !orphans.length,
      orphans.length ? `${orphans.length} line(s) point to a missing batch` : `${lines.length} lines checked`);

    const seenBatch = new Map<string, number>();
    const seenSite = new Map<string, Set<string>>();
    for (const l of lines) {
      const k = `${l.batch_id}|${l.employee_id}`;
      seenBatch.set(k, (seenBatch.get(k) ?? 0) + 1);
      const b = byId.get(l.batch_id);
      if (b) {
        const sk = `${l.employee_id}|${l.month}|${String(b.site ?? "").trim().toLowerCase()}`;
        if (!seenSite.has(sk)) seenSite.set(sk, new Set());
        seenSite.get(sk)!.add(l.batch_id);
      }
    }
    const dupBatch = [...seenBatch.values()].filter((n) => n > 1).length;
    integ("No employee twice in the same batch", !dupBatch,
      dupBatch ? `${dupBatch} employee(s) appear more than once in a batch` : "No duplicates");
    const dupSite = [...seenSite.values()].filter((s) => s.size > 1).length;
    integ("No employee in two batches for the same site and month", !dupSite,
      dupSite ? `${dupSite} employee/site/month combination(s) span several batches` : "No duplicates");

    const negPaid = lines.filter((l) => Number(l.paid ?? 0) < 0).length;
    integ("No negative paid amounts", !negPaid, negPaid ? `${negPaid} line(s) have a negative paid amount` : "OK");

    const paidStatus = new Set(["paid", "locked"]);
    const settledEmpty = batches.filter((b) => paidStatus.has(String(b.status ?? "").toLowerCase()) &&
      !lines.some((l) => l.batch_id === b.id)).length;
    integ("Paid/locked batches still have their lines", !settledEmpty,
      settledEmpty ? `${settledEmpty} settled batch(es) have no lines` : `${batches.length} batches checked`);

    return { items, checkedAt: new Date().toISOString() };
  });
