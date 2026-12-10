import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Copy, RefreshCw, XCircle } from "lucide-react";
import { checkForemanFundSetup } from "@/lib/foreman-fund.functions";

/** Admin-only check that the Foreman Funds tables and actions exist, with the steps to fix a gap. */
export function ForemanFundSetupPanel({ onlyWhenIncomplete = false }: { onlyWhenIncomplete?: boolean }) {
  const run = useServerFn(checkForemanFundSetup);
  const query = useQuery({ queryKey: ["foreman-fund-setup"], queryFn: () => run(), staleTime: 0, retry: false });
  const [copied, setCopied] = useState("");
  const data = query.data;
  if (onlyWhenIncomplete && (query.isLoading || data?.ready)) return null;

  const copyScript = async () => {
    try {
      const script = (await import("../../../fix-foreman-funds.sql?raw")).default;
      await navigator.clipboard.writeText(script);
      setCopied("Setup script copied. Paste it into the SQL editor and run it.");
    } catch {
      setCopied("Could not copy automatically. Open fix-foreman-funds.sql in the project files and copy its contents.");
    }
  };

  const incomplete = data?.items.filter((item) => item.state !== "found") ?? [];
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4" data-testid="foreman-fund-setup">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">Foreman Funds setup</h2>
          <p className="text-sm text-muted-foreground">
            {query.isLoading
              ? "Checking the payroll database…"
              : query.error
                ? (query.error as Error).message
                : data?.ready
                  ? "Everything Foreman Funds needs is available."
                  : `${incomplete.length} of ${data?.items.length ?? 0} items are not available yet.`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} /> Check again
        </button>
      </div>

      {data && (
        <ul className="divide-y rounded-lg border text-sm">
          {data.items.map((item) => (
            <li key={item.label} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 px-3 py-2">
              {item.state === "found" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 text-money" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 text-danger" />
              )}
              <div className="min-w-0">
                <div className="font-medium">
                  {item.label}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    ({item.kind === "table" ? "records" : "action"})
                  </span>
                </div>
                {item.state !== "found" && <div className="text-xs text-danger">{item.detail}</div>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {data && !data.ready && (
        <div className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
          <div className="mb-1 font-semibold">What to do</div>
          <ol className="list-decimal space-y-1 pl-5">
            {data.prerequisiteMissing && (
              <li>
                Payment records are missing, so run the payment control setup first (see the
                “Payment top-ups and corrections” item under Database updates).
              </li>
            )}
            <li>Open the SQL editor of the payroll database this app signs in to.</li>
            <li>
              Copy the setup script <span className="font-mono text-xs">{data.setupFile}</span>, paste
              it into the editor and run it. It can be run more than once and does not change
              existing payroll or payment records.
            </li>
            <li>Come back here and press “Check again”.</li>
          </ol>
          <button
            type="button"
            onClick={() => void copyScript()}
            className="mt-2 inline-flex h-9 items-center gap-2 rounded-md border bg-card px-3 text-sm font-semibold hover:bg-muted"
          >
            <Copy className="h-4 w-4" /> Copy setup script
          </button>
          {copied && <p className="mt-2 text-xs text-muted-foreground">{copied}</p>}
        </div>
      )}
    </div>
  );
}
