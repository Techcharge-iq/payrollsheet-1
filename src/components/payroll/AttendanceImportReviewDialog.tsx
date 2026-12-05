import { useMemo, useState } from "react";
import { CheckCircle2, Search, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { reviewAttendanceImport, type AttendanceImportDefaults, type AttendanceImportEmployee, type AttendanceImportRecord, type AttendanceReviewSource } from "@/lib/attendance-import";
import type { AttendanceReviewChoices, AttendanceReviewRow } from "@/lib/attendance-review-types";

function EmployeeMatch({ row, employees, skipped, onMatch, onSkip }: {
  row: AttendanceReviewRow;
  employees: AttendanceImportEmployee[];
  skipped: boolean;
  onMatch: (id: number | undefined) => void;
  onSkip: (value: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const found = employees.filter((employee) => employee.id === row.employeeId ||
    `${employee.name} ${employee.id_number ?? ""} ${employee.id}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="grid gap-3 border-b border-border py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
      <div className="min-w-0 text-sm">
        <p className="break-words font-semibold">Row {row.rowNumber} · {row.name || "Unnamed worker"}</p>
        <p className="break-words text-xs text-muted-foreground">ID: {row.identifier || "Not provided"}{row.trade ? ` · ${row.trade}` : ""}</p>
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-3 text-muted-foreground" />
          <Input aria-label={`Search employee for row ${row.rowNumber}`} placeholder="Search name or employee ID" value={search} onChange={(event) => setSearch(event.target.value)} disabled={skipped} className="pl-8" />
        </div>
        <select aria-label={`Match employee for row ${row.rowNumber}`} className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground disabled:opacity-50" value={row.employeeId ?? ""} disabled={skipped} onChange={(event) => onMatch(event.target.value ? Number(event.target.value) : undefined)}>
          <option value="">Select existing employee…</option>
          {found.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} — ID {employee.id_number || employee.id}</option>)}
        </select>
      </div>
      <label className="flex min-h-11 items-center gap-2 self-start py-2 text-xs font-medium">
        <Checkbox className="!min-h-4 size-4" checked={skipped} onCheckedChange={(value) => onSkip(value === true)} />Skip row {row.rowNumber}
      </label>
    </div>
  );
}

export function AttendanceImportReviewDialog({ source, employees, month, defaults, onClose, onApply }: {
  source: AttendanceReviewSource;
  employees: AttendanceImportEmployee[];
  month: string;
  defaults: AttendanceImportDefaults;
  onClose: () => void;
  onApply: (records: AttendanceImportRecord[]) => void;
}) {
  const [draftSource, setDraftSource] = useState(source);
  const [site, setSite] = useState(defaults.site ?? "");
  const [foreman, setForeman] = useState(defaults.foreman ?? "");
  const [choices, setChoices] = useState<AttendanceReviewChoices>({ matches: {}, skippedRows: [], cells: {} });
  const [issuesOnly, setIssuesOnly] = useState(false);
  const result = useMemo(() => reviewAttendanceImport(draftSource, employees, month, { site, foreman }, choices), [draftSource, employees, month, site, foreman, choices]);
  const problemRows = new Set(result.issues.map((issue) => issue.rowNumber));
  const displayedRows = issuesOnly ? result.rows.filter((row) => problemRows.has(row.rowNumber)) : result.rows;
  const canApply = result.issues.length === 0 && result.records.length > 0;
  const apply = () => {
    const checked = reviewAttendanceImport(draftSource, employees, month, { site, foreman }, choices);
    if (checked.issues.length === 0 && checked.records.length > 0) onApply(checked.records);
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-1rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-lg p-0 text-foreground">
        <header className="shrink-0 border-b border-border px-4 py-4 pr-12">
          <DialogTitle>Attendance import review</DialogTitle>
          <DialogDescription className="mt-1">{month} · {result.rows.length} employee rows · {result.records.length} attendance entries · {choices.skippedRows.length} skipped</DialogDescription>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">Default site<Input value={site} onChange={(event) => setSite(event.target.value)} /></label>
            <label className="space-y-1 text-xs font-medium">Default foreman<Input value={foreman} onChange={(event) => setForeman(event.target.value)} /></label>
          </div>
          <section aria-label="Upload issues" className="space-y-2">
            <h3 className={`flex items-center gap-2 text-sm font-semibold ${result.issues.length ? "text-danger" : "text-primary"}`}>
              {result.issues.length ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
              {result.issues.length ? `${result.issues.length} issues to resolve` : "All rows checked"}
            </h3>
            {result.issues.length > 0 && <ul className="max-h-60 space-y-2 overflow-y-auto rounded-md border border-border p-3">
              {result.issues.map((issue, index) => <li key={`${issue.rowNumber}:${issue.columnIndex ?? issue.kind}:${index}`} className="space-y-1 text-xs">
                <p className="break-words text-danger">{issue.message}</p>
                {issue.columnIndex !== undefined && <Input aria-label={`Correct row ${issue.rowNumber} column ${issue.columnIndex + 1}`} value={choices.cells[`${issue.rowNumber}:${issue.columnIndex}`] ?? issue.value ?? ""} onChange={(event) => {
                  const key = `${issue.rowNumber}:${issue.columnIndex}`;
                  setChoices((current) => ({ ...current, cells: { ...current.cells, [key]: event.target.value } }));
                }} className="max-w-48" />}
              </li>)}
            </ul>}
          </section>
          <section aria-label="Employee matching">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <h3 className="text-sm font-semibold">Employee matches</h3>
              <label className="flex min-h-11 items-center gap-2 text-xs"><Checkbox className="!min-h-4 size-4" checked={issuesOnly} onCheckedChange={(value) => setIssuesOnly(value === true)} />Issues only</label>
            </div>
            {displayedRows.map((row) => <div key={row.rowNumber}>
              <EmployeeMatch row={row} employees={employees} skipped={choices.skippedRows.includes(row.rowNumber)} onMatch={(id) => setChoices((current) => {
                const matches = { ...current.matches };
                if (id === undefined) matches[row.rowNumber] = -1;
                else matches[row.rowNumber] = id;
                return { ...current, matches };
              })} onSkip={(skip) => setChoices((current) => ({ ...current, skippedRows: skip ? [...current.skippedRows, row.rowNumber] : current.skippedRows.filter((number) => number !== row.rowNumber) }))} />
              {draftSource.format === "rows" && problemRows.has(row.rowNumber) && <details className="border-b border-border py-2 text-xs">
                <summary className="cursor-pointer font-medium">Row {row.rowNumber} details</summary>
                <div className="grid gap-2 py-3 sm:grid-cols-3">{Object.entries(draftSource.rows.find((item) => item.rowNumber === row.rowNumber)?.values ?? {}).map(([field, value]) => <label key={field} className="space-y-1">{field}<Input value={value} aria-label={`Row ${row.rowNumber} ${field}`} onChange={(event) => setDraftSource((current) => current.format !== "rows" ? current : { ...current, rows: current.rows.map((item) => item.rowNumber === row.rowNumber ? { ...item, values: { ...item.values, [field]: event.target.value } } : item) })} /></label>)}</div>
              </details>}
            </div>)}
          </section>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-4 py-3">
          <span aria-live="polite" className="mr-auto text-xs text-muted-foreground">{result.records.length} entries ready{result.issues.length ? ` · ${result.issues.length} unresolved` : ""}</span>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={apply} disabled={!canApply}>Apply Matches &amp; Continue</Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}