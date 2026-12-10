import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { runDiagnostics } from "@/lib/diagnostics.functions";
import { runMigrationStatus } from "@/lib/migration-status.functions";
import { ForemanFundSetupPanel } from "./ForemanFundSetupPanel";

const BADGE: Record<string, { text: string; cls: string }> = {
  applied: { text: "Applied", cls: "bg-money/15 text-money" },
  ok: { text: "OK", cls: "bg-money/15 text-money" },
  missing: { text: "Not applied", cls: "bg-danger/15 text-danger" },
  issue: { text: "Issue", cls: "bg-danger/15 text-danger" },
  manual: { text: "Check manually", cls: "bg-warn/15 text-warn" },
};

function MigrationStatusPanel() {
  const run = useServerFn(runMigrationStatus);
  const q = useQuery({ queryKey: ["migration-status"], queryFn: () => run(), staleTime: 0 });
  const items = q.data?.items ?? [];
  const section = (key: "migration" | "integrity", title: string) => (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="border-b bg-muted px-3 py-2 text-xs font-semibold uppercase text-muted-foreground">{title}</div>
      {items.filter((i) => i.section === key).map((i) => (
        <div key={i.label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-t px-3 py-2 first:border-t-0">
          <div className="min-w-0">
            <div className="text-sm font-medium">{i.label}</div>
            {i.file && <div className="font-mono text-[11px] text-muted-foreground">{i.file}</div>}
            <div className="text-xs text-muted-foreground">{i.detail}</div>
          </div>
          <span className={`h-fit shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${BADGE[i.state]?.cls}`}>{BADGE[i.state]?.text}</span>
        </div>
      ))}
    </div>
  );
  return (
    <div className="space-y-3" data-testid="migration-status">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div>
          <h2 className="text-lg font-semibold">Migration Status &amp; Data Integrity</h2>
          <p className="text-sm text-muted-foreground">
            {q.isLoading ? "Checking…" : q.error ? (q.error as Error).message
              : `Read-only check · ${q.data ? new Date(q.data.checkedAt).toLocaleString() : ""}`}
          </p>
        </div>
        <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching}
          className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} /> Check again
        </button>
      </div>
      {items.length > 0 && (<>{section("migration", "Database updates")}{section("integrity", "Data integrity")}</>)}
    </div>
  );
}

export function DiagnosticsTab() {
  const run = useServerFn(runDiagnostics);
  const query = useQuery({ queryKey: ["admin-diagnostics"], queryFn: () => run(), staleTime: 0 });
  const checks = query.data?.checks ?? [];
  const failed = checks.filter((c) => !c.ok);

  return (
    <div className="space-y-4">
      <MigrationStatusPanel />
      <ForemanFundSetupPanel />
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
        <div>
          <h2 className="text-lg font-semibold">System Diagnostics</h2>
          <p className="text-sm text-muted-foreground">
            {query.isLoading
              ? "Checking payroll database…"
              : query.error
                ? (query.error as Error).message
                : failed.length
                  ? `${failed.length} issue(s) found out of ${checks.length} checks`
                  : `All ${checks.length} checks passed`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /> Re-run
          checks
        </button>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="p-2">Check</th>
              <th className="p-2">Status</th>
              <th className="p-2">Details / fix</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((c) => (
              <tr key={c.label} className="border-t">
                <td className="p-2 font-mono text-xs">{c.label}</td>
                <td className="p-2">
                  {c.ok ? (
                    <span className="inline-flex items-center gap-1 text-money">
                      <CheckCircle2 className="h-4 w-4" /> OK
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-danger">
                      <XCircle className="h-4 w-4" /> Missing
                    </span>
                  )}
                </td>
                <td className="p-2 text-xs text-muted-foreground">
                  {c.detail}
                  {c.fix && <div className="mt-1 font-medium text-foreground">{c.fix}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
