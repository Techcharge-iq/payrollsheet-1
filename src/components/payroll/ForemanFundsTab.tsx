import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dbAny } from "@/integrations/supabase/external-client";
import { fetchAllPages } from "@/lib/paged-query";
import { Pencil, Trash2 } from "lucide-react";
import {
  confirmPayrollForemanDistribution,
  deletePayrollForemanFund,
  releasePayrollForemanFund,
  reversePayrollForemanDistribution,
  updatePayrollForemanDistribution,
  updatePayrollForemanFund,
} from "@/lib/foreman-fund.functions";
import {
  foremanFundDeleteBlock,
  foremanFundRemaining,
  validateForemanDistribution,
  validateForemanDistributionEdit,
  validateForemanFundEdit,
  validateForemanFundRelease,
} from "@/lib/foreman-funds";
import { ForemanFundSetupPanel } from "./ForemanFundSetupPanel";
import type { Employee } from "@/lib/payroll";
import { btnGold, btnIcon, btnOutline, card, input, select } from "./ui";

type Target = { kind: "fund" | "distribution"; row: any };
const EMPTY_FORM = { foreman: "", amount: "", date: "", reference: "", notes: "", reason: "" };

interface Props {
  employees: Employee[];
  role: string;
  notify: (message: string, tone?: "ok" | "warn") => void;
}

const money = (value: number) =>
  value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 });

export function ForemanFundsTab({ employees, role, notify }: Props) {
  const queryClient = useQueryClient();
  const [batchId, setBatchId] = useState("");
  const [foremanId, setForemanId] = useState("");
  const [fundAmount, setFundAmount] = useState("");
  const [transferDate, setTransferDate] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [fundId, setFundId] = useState("");
  const [lineId, setLineId] = useState("");
  const [distributionAmount, setDistributionAmount] = useState("");
  const [distributionDate, setDistributionDate] = useState(new Date().toISOString().slice(0, 10));
  const [confirmationReference, setConfirmationReference] = useState("");

  const dataQuery = useQuery({
    queryKey: ["foreman-funds"],
    queryFn: async () => {
      const [batches, lines, funds, distributions, foremen, transactions] = await Promise.all([
        fetchAllPages<any>(() => dbAny.from("payroll_batches").select("id,month,site,status").order("month", { ascending: false }), "id"),
        fetchAllPages<any>(() => dbAny.from("payroll_lines").select("id,batch_id,employee_id,month,net_salary,net_pay,paid").order("id", { ascending: true }), "id"),
        fetchAllPages<any>(() => dbAny.from("payroll_foreman_funds").select("*").order("transfer_date", { ascending: false }), "id"),
        fetchAllPages<any>(() => dbAny.from("payroll_foreman_distributions").select("*").order("distribution_date", { ascending: false }), "id"),
        fetchAllPages<any>(() => dbAny.from("users").select("user_id,full_name,email,role").eq("role", "foreman").order("full_name", { ascending: true }), "user_id"),
        fetchAllPages<any>(() => dbAny.from("payroll_payment_transactions").select("*").eq("transaction_status", "COMPLETED").order("payment_date", { ascending: false }), "id"),
      ]);
      return { batches, lines, funds, distributions, foremen, transactions };
    },
  });

  const batches = dataQuery.data?.batches ?? [];
  const lines = dataQuery.data?.lines ?? [];
  const funds = dataQuery.data?.funds ?? [];
  const distributions = dataQuery.data?.distributions ?? [];
  const foremen = dataQuery.data?.foremen ?? [];
  const transactions = dataQuery.data?.transactions ?? [];

  const selectedFund = funds.find((fund: any) => fund.id === fundId);
  const selectedBatchId = selectedFund?.payroll_batch_id ?? "";
  const availableLines = useMemo(
    () => lines.filter((line: any) => line.batch_id === (batchId || selectedBatchId)),
    [lines, batchId, selectedBatchId],
  );
  const releaseMutation = useMutation({
    mutationFn: () =>
      releasePayrollForemanFund({
        data: {
          payroll_batch_id: batchId,
          foreman_user_id: foremanId,
          transfer_date: transferDate,
          amount: Number(fundAmount),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
          idempotency_key: `fund-${crypto.randomUUID()}`,
        },
      }),
    onSuccess: () => {
      notify("Foreman fund released and recorded.");
      setFundAmount("");
      setReference("");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: ["foreman-funds"] });
    },
    onError: (error) => notify(error instanceof Error ? error.message : "Could not release fund.", "warn"),
  });
  const distributionMutation = useMutation({
    mutationFn: () => {
      const fund = funds.find((item: any) => item.id === fundId);
      const line = lines.find((item: any) => item.id === lineId);
      if (!fund || !line) throw new Error("Select a fund and payroll line.");
      const fundDistributed = distributions
        .filter((item: any) => item.fund_id === fundId && item.status === "CONFIRMED")
        .reduce((sum: number, item: any) => sum + Number(item.distributed_amount), 0);
      const employeePaid = Number(line.paid ?? 0);
      const employeeNet = Number(line.net_pay ?? line.net_salary ?? 0);
      const alreadyDistributed = distributions.some(
        (item: any) => item.fund_id === fundId && item.payroll_line_id === lineId && item.status === "CONFIRMED",
      );
      const amount = Number(distributionAmount);
      const error = validateForemanDistribution({
        fundAmount: Number(fund.amount),
        distributed: fundDistributed,
        employeeNet,
        employeePaid,
        alreadyDistributedToLine: alreadyDistributed,
      }, amount);
      if (error) throw new Error(error);
      return confirmPayrollForemanDistribution({
        data: {
          fund_id: fundId,
          payroll_line_id: lineId,
          employee_id: Number(line.employee_id),
          distributed_amount: amount,
          distribution_date: distributionDate,
          ...(confirmationReference.trim()
            ? { confirmation_reference: confirmationReference.trim() }
            : {}),
          idempotency_key: `distribution-${crypto.randomUUID()}`,
        },
      });
    },
    onSuccess: () => {
      notify("Employee distribution confirmed; employee paid balance updated.");
      setDistributionAmount("");
      setConfirmationReference("");
      void queryClient.invalidateQueries({ queryKey: ["foreman-funds"] });
      void queryClient.invalidateQueries({ queryKey: ["payroll-payment-control"] });
    },
    onError: (error) => notify(error instanceof Error ? error.message : "Could not confirm distribution.", "warn"),
  });

  const [editing, setEditing] = useState<Target | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [deleting, setDeleting] = useState<Target | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const isAdmin = role === "admin";
  const confirmedFor = (id: string) =>
    distributions.filter((item: any) => item.fund_id === id && item.status === "CONFIRMED");
  const distributedFor = (id: string) =>
    confirmedFor(id).reduce((sum: number, item: any) => sum + Number(item.distributed_amount), 0);
  const foremanName = (id: string) => {
    const foreman = foremen.find((item: any) => item.user_id === id);
    return foreman?.full_name || foreman?.email || "—";
  };
  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["foreman-funds"] });
    void queryClient.invalidateQueries({ queryKey: ["payroll-payment-control"] });
  };
  const startEdit = (target: Target) => {
    const row = target.row;
    setForm(
      target.kind === "fund"
        ? { foreman: row.foreman_user_id ?? "", amount: String(Number(row.amount)), date: row.transfer_date ?? "", reference: row.bank_payment_reference ?? "", notes: row.notes ?? "", reason: "" }
        : { foreman: "", amount: String(Number(row.distributed_amount)), date: row.distribution_date ?? "", reference: row.confirmation_reference ?? "", notes: row.notes ?? "", reason: "" },
    );
    setEditing(target);
  };
  const editMutation = useMutation({
    mutationFn: async () => {
      if (!editing) throw new Error("Nothing selected.");
      const amount = Number(form.amount);
      const row = editing.row;
      if (!form.date) throw new Error("Enter the date.");
      if (editing.kind === "fund") {
        const invalid = validateForemanFundEdit(amount, distributedFor(row.id));
        if (invalid) throw new Error(invalid);
        if (!form.foreman) throw new Error("Select the foreman.");
        return updatePayrollForemanFund({
          data: {
            fund_id: row.id,
            foreman_user_id: form.foreman,
            transfer_date: form.date,
            amount,
            ...(form.reference.trim() ? { reference: form.reference.trim() } : {}),
            ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
          },
        });
      }
      const fund = funds.find((item: any) => item.id === row.fund_id);
      const line = lines.find((item: any) => item.id === row.payroll_line_id);
      const current = Number(row.distributed_amount);
      const changed = Math.abs(amount - current) > 0.0005 || form.date !== row.distribution_date;
      if (fund && line) {
        const invalid = validateForemanDistributionEdit({
          fundAmount: Number(fund.amount),
          fundDistributed: distributedFor(fund.id),
          employeeNet: Number(line.net_pay ?? line.net_salary ?? 0),
          employeePaid: Number(line.paid ?? 0),
          currentAmount: current,
        }, amount);
        if (invalid) throw new Error(invalid);
      }
      if (changed && form.reason.trim().length < 3) {
        throw new Error("Enter a reason for changing the amount or date.");
      }
      return updatePayrollForemanDistribution({
        data: {
          distribution_id: row.id,
          distributed_amount: amount,
          distribution_date: form.date,
          ...(form.reference.trim() ? { confirmation_reference: form.reference.trim() } : {}),
          ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
          ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
        },
      });
    },
    onSuccess: () => {
      notify(editing?.kind === "fund" ? "Foreman payment updated." : "Employee payment updated; paid balance corrected.");
      setEditing(null);
      refreshAll();
    },
    onError: (error) => notify(error instanceof Error ? error.message : "Could not save the change.", "warn"),
  });
  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!deleting) throw new Error("Nothing selected.");
      if (deleteReason.trim().length < 3) throw new Error("Enter a reason for deleting.");
      if (deleting.kind === "fund") {
        const blocked = foremanFundDeleteBlock(confirmedFor(deleting.row.id).length);
        if (blocked) throw new Error(blocked);
        return deletePayrollForemanFund({ data: { fund_id: deleting.row.id, reason: deleteReason.trim() } });
      }
      return reversePayrollForemanDistribution({
        data: { distribution_id: deleting.row.id, reason: deleteReason.trim() },
      });
    },
    onSuccess: () => {
      notify(deleting?.kind === "fund" ? "Foreman payment deleted." : "Employee payment deleted; amount removed from the employee's paid balance.");
      setDeleting(null);
      setDeleteReason("");
      if (deleting?.kind === "fund" && deleting.row.id === fundId) setFundId("");
      refreshAll();
    },
    onError: (error) => notify(error instanceof Error ? error.message : "Could not delete.", "warn"),
  });

  const canRelease = ["admin", "hr"].includes(role);
  const canConfirm = ["admin", "hr", "manager", "foreman"].includes(role);

  const exportStatement = () => {
    const rows = [
      ["Type", "Employee ID", "Payroll Month", "Site", "Amount", "Reference", "Status"],
      ...funds.map((fund: any) => {
        const batch = batches.find((item: any) => item.id === fund.payroll_batch_id);
        return ["FOREMAN FUND RELEASE", "", batch?.month ?? "", batch?.site ?? "", Number(fund.amount), fund.bank_payment_reference ?? "", fund.status];
      }),
      ...distributions
        .filter((item: any) => item.status === "CONFIRMED")
        .map((item: any) => ["FOREMAN DISTRIBUTION", item.employee_id, item.payroll_month, "", Number(item.distributed_amount), item.confirmation_reference ?? "", "CONFIRMED"]),
      ...transactions
        .filter((item: any) => item.source !== "FOREMAN_DISTRIBUTION")
        .map((item: any) => ["DIRECT EMPLOYEE PAYMENT", item.employee_id, item.payroll_month, item.site_name, Number(item.amount), item.reference_number ?? "", item.transaction_status]),
    ];
    const csv = rows
      .map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "foreman-fund-distribution-statement.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Foreman accountability</p>
          <h1 className="font-display text-2xl font-extrabold text-navy">Foreman Funds</h1>
        </div>
        <button type="button" className={btnOutline} onClick={exportStatement}>
          Export CSV statement
        </button>
      </header>

      {isAdmin && <ForemanFundSetupPanel onlyWhenIncomplete />}
      {dataQuery.error && (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
          Could not load Foreman Funds: {(dataQuery.error as Error).message}.{" "}
          {isAdmin
            ? "Check the setup items above, or open Diagnostics."
            : "Ask an administrator to check the Foreman Funds setup in Diagnostics."}
        </p>
      )}

      {canRelease && (
        <div className={`${card} grid gap-3 p-4 md:grid-cols-6`}>
          <select className={select} value={batchId} onChange={(event) => setBatchId(event.target.value)}>
            <option value="">Select payroll batch</option>
            {batches.map((batch: any) => (
              <option key={batch.id} value={batch.id}>{batch.month} — {batch.site}</option>
            ))}
          </select>
          <select className={select} value={foremanId} onChange={(event) => setForemanId(event.target.value)}>
            <option value="">Select foreman</option>
            {foremen.map((foreman: any) => (
              <option key={foreman.user_id} value={foreman.user_id}>{foreman.full_name || foreman.email || foreman.user_id}</option>
            ))}
          </select>
          <input className={input} type="number" min="0.001" step="0.001" placeholder="Fund amount" value={fundAmount} onChange={(event) => setFundAmount(event.target.value)} />
          <input className={input} type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} />
          <input className={input} placeholder="Bank reference" value={reference} onChange={(event) => setReference(event.target.value)} />
          <button
            type="button"
            className={btnGold}
            disabled={!batchId || !foremanId || !fundAmount}
            onClick={() => {
              const error = validateForemanFundRelease(Number(fundAmount));
              if (error) notify(error, "warn");
              else releaseMutation.mutate();
            }}
          >
            Release fund
          </button>
          <textarea className={`${input} md:col-span-6`} placeholder="Notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
        </div>
      )}

      {canConfirm && (
        <div className={`${card} grid gap-3 p-4 md:grid-cols-5`}>
          <select className={select} value={fundId} onChange={(event) => { setFundId(event.target.value); setLineId(""); }}>
            <option value="">Select released fund</option>
            {funds.map((fund: any) => (
              <option key={fund.id} value={fund.id}>
                {fund.status} — {money(Number(fund.amount))}
              </option>
            ))}
          </select>
          <select className={select} value={lineId} onChange={(event) => setLineId(event.target.value)} disabled={!fundId}>
            <option value="">Select employee payroll line</option>
            {availableLines.map((line: any) => {
              const employee = employees.find((item) => item.id === Number(line.employee_id));
              return (
                <option key={line.id} value={line.id}>
                  {employee?.name ?? line.employee_id} — net {money(Number(line.net_pay ?? line.net_salary ?? 0))}
                </option>
              );
            })}
          </select>
          <input className={input} type="number" min="0.001" step="0.001" placeholder="Distributed amount" value={distributionAmount} onChange={(event) => setDistributionAmount(event.target.value)} />
          <input className={input} type="date" value={distributionDate} onChange={(event) => setDistributionDate(event.target.value)} />
          <button type="button" className={btnGold} disabled={!fundId || !lineId || !distributionAmount} onClick={() => distributionMutation.mutate()}>
            Confirm distribution
          </button>
          <input className={`${input} md:col-span-5`} placeholder="Confirmation evidence/reference" value={confirmationReference} onChange={(event) => setConfirmationReference(event.target.value)} />
        </div>
      )}

      <div className={`${card} overflow-x-auto p-4`}>
        <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">Date</th>
              <th>Foreman</th>
              <th>Batch</th>
              <th>Reference</th>
              <th className="text-right">Released</th>
              <th className="text-right">Distributed</th>
              <th className="text-right">Undistributed</th>
              <th>Status</th>
              {isAdmin && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {funds.length === 0 && (
              <tr>
                <td colSpan={9} className="p-4 text-center text-muted-foreground">
                  No foreman payments recorded yet.
                </td>
              </tr>
            )}
            {funds.map((fund: any) => {
              const fundDistributions = distributions.filter(
                (item: any) => item.fund_id === fund.id && item.status === "CONFIRMED",
              );
              const distributed = fundDistributions.reduce(
                (sum: number, item: any) => sum + Number(item.distributed_amount),
                0,
              );
              const batch = batches.find((item: any) => item.id === fund.payroll_batch_id);
              return (
                <tr key={fund.id} className="border-b">
                  <td className="whitespace-nowrap p-2">{fund.transfer_date}</td>
                  <td>{foremanName(fund.foreman_user_id)}</td>
                  <td>{batch ? `${batch.month} · ${batch.site}` : fund.payroll_batch_id.slice(0, 8)}</td>
                  <td>{fund.bank_payment_reference || "—"}</td>
                  <td className="text-right">{money(Number(fund.amount))}</td>
                  <td className="text-right">{money(distributed)}</td>
                  <td className="text-right font-bold">{money(foremanFundRemaining(Number(fund.amount), distributed))}</td>
                  <td>{fund.status}</td>
                  {isAdmin && (
                    <td className="whitespace-nowrap py-1 text-right">
                      <button type="button" className={btnIcon} aria-label="Edit foreman payment" onClick={() => startEdit({ kind: "fund", row: fund })}>
                        <Pencil size={14} />
                      </button>{" "}
                      <button type="button" className={btnIcon} aria-label="Delete foreman payment" onClick={() => { setDeleteReason(""); setDeleting({ kind: "fund", row: fund }); }}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className={`${card} overflow-x-auto p-4`}>
        <h2 className="mb-3 font-bold text-navy">Employee payments made by foremen</h2>
        <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">Date</th>
              <th>Employee</th>
              <th>Foreman</th>
              <th>Month</th>
              <th className="text-right">Amount</th>
              <th>Reference</th>
              <th>Status</th>
              {isAdmin && <th className="text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {distributions.length === 0 && (
              <tr>
                <td colSpan={8} className="p-4 text-center text-muted-foreground">
                  No employee payments confirmed yet.
                </td>
              </tr>
            )}
            {distributions.map((item: any) => {
              const employee = employees.find((entry) => entry.id === Number(item.employee_id));
              const fund = funds.find((entry: any) => entry.id === item.fund_id);
              const reversed = item.status !== "CONFIRMED";
              return (
                <tr key={item.id} className={`border-b ${reversed ? "text-muted-foreground line-through" : ""}`}>
                  <td className="whitespace-nowrap p-2">{item.distribution_date}</td>
                  <td>{employee?.name ?? item.employee_id}</td>
                  <td>{fund ? foremanName(fund.foreman_user_id) : "—"}</td>
                  <td>{item.payroll_month}</td>
                  <td className="text-right">{money(Number(item.distributed_amount))}</td>
                  <td>{item.confirmation_reference || "—"}</td>
                  <td>{reversed ? "DELETED" : "CONFIRMED"}</td>
                  {isAdmin && (
                    <td className="whitespace-nowrap py-1 text-right">
                      {!reversed && (
                        <>
                          <button type="button" className={btnIcon} aria-label="Edit employee payment" onClick={() => startEdit({ kind: "distribution", row: item })}>
                            <Pencil size={14} />
                          </button>{" "}
                          <button type="button" className={btnIcon} aria-label="Delete employee payment" onClick={() => { setDeleteReason(""); setDeleting({ kind: "distribution", row: item }); }}>
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className={`${card} overflow-x-auto p-4`}>
        <h2 className="mb-3 font-bold text-navy">Direct employee payments (not foreman distributions)</h2>
        <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">Employee</th>
              <th>Month</th>
              <th>Site</th>
              <th className="text-right">Amount</th>
              <th>Reference</th>
            </tr>
          </thead>
          <tbody>
            {transactions
              .filter((item: any) => item.source !== "FOREMAN_DISTRIBUTION")
              .map((item: any) => {
                const employee = employees.find((entry) => entry.id === Number(item.employee_id));
                return (
                  <tr key={item.id} className="border-b">
                    <td className="p-2">{employee?.name ?? item.employee_id}</td>
                    <td>{item.payroll_month}</td>
                    <td>{item.site_name}</td>
                    <td className="text-right">{money(Number(item.amount))}</td>
                    <td>{item.reference_number || "—"}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-3" onClick={() => setEditing(null)}>
          <div role="dialog" aria-label="Edit payment" className={`${card} max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto p-4`} onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-extrabold text-navy">
              {editing.kind === "fund" ? "Edit foreman payment" : "Edit employee payment"}
            </h3>
            {editing.kind === "fund" && (
              <label className="block text-xs font-semibold text-slate-600">
                Foreman
                <select className={`${select} mt-1 w-full`} value={form.foreman} disabled={confirmedFor(editing.row.id).length > 0} onChange={(event) => setForm({ ...form, foreman: event.target.value })}>
                  <option value="">Select foreman</option>
                  {foremen.map((foreman: any) => (
                    <option key={foreman.user_id} value={foreman.user_id}>{foreman.full_name || foreman.email || foreman.user_id}</option>
                  ))}
                </select>
                {confirmedFor(editing.row.id).length > 0 && (
                  <span className="mt-1 block font-normal text-muted-foreground">
                    The foreman is fixed once employees were paid from this fund; {money(distributedFor(editing.row.id))} already paid out.
                  </span>
                )}
              </label>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-slate-600">
                Amount
                <input className={`${input} mt-1 w-full`} type="number" min="0.001" step="0.001" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
              </label>
              <label className="block text-xs font-semibold text-slate-600">
                Date
                <input className={`${input} mt-1 w-full`} type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
              </label>
            </div>
            <label className="block text-xs font-semibold text-slate-600">
              Reference
              <input className={`${input} mt-1 w-full`} value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} />
            </label>
            <label className="block text-xs font-semibold text-slate-600">
              Notes
              <textarea className={`${input} mt-1 w-full`} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
            </label>
            {editing.kind === "distribution" && (
              <label className="block text-xs font-semibold text-slate-600">
                Reason (needed when the amount or date changes)
                <input className={`${input} mt-1 w-full`} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} />
                <span className="mt-1 block font-normal text-muted-foreground">
                  The old payment is kept in the payment history as reversed and the corrected one is recorded in its place.
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className={btnOutline} onClick={() => setEditing(null)}>Cancel</button>
              <button type="button" className={btnGold} disabled={editMutation.isPending || !form.amount} onClick={() => editMutation.mutate()}>
                {editMutation.isPending ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleting && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-3" onClick={() => setDeleting(null)}>
          <div role="dialog" aria-label="Delete payment" className={`${card} w-full max-w-md space-y-3 p-4`} onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-extrabold text-navy">
              {deleting.kind === "fund" ? "Delete foreman payment?" : "Delete employee payment?"}
            </h3>
            <p className="text-sm text-slate-700">
              {deleting.kind === "fund"
                ? `${money(Number(deleting.row.amount))} released to ${foremanName(deleting.row.foreman_user_id)} on ${deleting.row.transfer_date} will be removed.`
                : `${money(Number(deleting.row.distributed_amount))} will be taken back off the employee's paid balance and returned to the foreman's fund. The payment history keeps it as reversed.`}
            </p>
            {deleting.kind === "fund" && foremanFundDeleteBlock(confirmedFor(deleting.row.id).length) && (
              <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-2 text-sm text-danger">
                {foremanFundDeleteBlock(confirmedFor(deleting.row.id).length)}
              </p>
            )}
            <label className="block text-xs font-semibold text-slate-600">
              Reason
              <input className={`${input} mt-1 w-full`} value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} />
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className={btnOutline} onClick={() => setDeleting(null)}>Cancel</button>
              <button
                type="button"
                className={btnGold}
                disabled={
                  deleteMutation.isPending ||
                  deleteReason.trim().length < 3 ||
                  (deleting.kind === "fund" && confirmedFor(deleting.row.id).length > 0)
                }
                onClick={() => deleteMutation.mutate()}
              >
                {deleteMutation.isPending ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
