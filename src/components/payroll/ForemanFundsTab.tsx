import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dbAny } from "@/integrations/supabase/external-client";
import { fetchAllPages } from "@/lib/paged-query";
import {
  confirmPayrollForemanDistribution,
  releasePayrollForemanFund,
} from "@/lib/foreman-fund.functions";
import { foremanFundRemaining, validateForemanDistribution, validateForemanFundRelease } from "@/lib/foreman-funds";
import type { Employee } from "@/lib/payroll";
import { btnGold, btnOutline, card, input, select } from "./ui";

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
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="p-2">Fund</th>
              <th>Batch</th>
              <th className="text-right">Released</th>
              <th className="text-right">Distributed</th>
              <th className="text-right">Undistributed</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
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
                  <td className="p-2 font-mono text-xs">{fund.id.slice(0, 8)}</td>
                  <td>{batch ? `${batch.month} · ${batch.site}` : fund.payroll_batch_id.slice(0, 8)}</td>
                  <td className="text-right">{money(Number(fund.amount))}</td>
                  <td className="text-right">{money(distributed)}</td>
                  <td className="text-right font-bold">{money(foremanFundRemaining(Number(fund.amount), distributed))}</td>
                  <td>{fund.status}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className={`${card} overflow-x-auto p-4`}>
        <h2 className="mb-3 font-bold text-navy">Direct employee payments (not foreman distributions)</h2>
        <table className="w-full text-sm">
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
    </section>
  );
}
