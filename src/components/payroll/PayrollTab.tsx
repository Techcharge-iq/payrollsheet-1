import { attendanceEmployeeOrder } from "@/lib/attendance-order";
import {
  attendanceBelongsToBatch,
  advanceRecoverySite,
  consolidateEmployeeMonthAttendance,
  lastActiveSite,
  resolvePayrollAssignment,
  siteAdvanceDeduction,
  sameSite,
  remainingAdvanceForBatch,
} from "@/lib/multi-site-payroll";
import {
  calendarSiteFood,
  calendarSiteFoodDays,
  monthlyCalendarFood,
  type FoodDeployment,
} from "@/lib/food-calendar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileSpreadsheet,
  HardHat,
  ListChecks,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Share2,
  Trash2,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import {
  computeNet,
  fmt,
  currentAdvanceEntryBalance,
  calculatePayroll,
  currentPayrollMonth,
  lineGross,
  lockedEmployeeIds,
  payrollEmployeeCount,
  monthLabel,
  payrollMonthOptions,
  nextPayrollMonth,
  PAYROLL_POLICY,
  PAYROLL_CALCULATION_VERSION,
  type PayrollBatchStatus,
  toNum,
  type AdvanceTx,
  type Employee,
  type PayrollBatch,
  type PayrollLine,
} from "@/lib/payroll";
import {
  useBatches,
  useCurrentPayrollAdvanceBalances,
  useTimesheetsForMonth,
} from "@/lib/payroll-data";
import { useActiveForemen, useProjects } from "@/lib/management-data";
import { comparePayrollCoverage } from "@/lib/payroll-coverage";
import { PayrollCoverageDialog } from "./PayrollCoverageDialog";
import { downloadPayrollImportTemplate, readPayrollImport } from "@/lib/payroll-excel";
import {
  downloadPayrollBatch,
  payrollBatchBlob,
  payrollBatchFilename,
} from "@/lib/payroll-batch-pdf";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { btnGold, btnIcon, btnOutline, btnPrimary, card, input, inputSm, select } from "./ui";
import { NewAdvanceValue } from "./NewAdvanceValue";
import { dbAny } from "@/integrations/supabase/external-client";
import { fetchAllPages } from "@/lib/paged-query";
import { canDeleteUnpaidPayroll, hasProtectedPayrollPayment } from "@/lib/payroll-deletion";
import { assertPayrollStatusTransition, canTransitionPayrollStatus, canEditPayrollEmployees, hasLinePayment, isPayrollBatchFinalized } from "@/lib/payroll-editability";
import { assertPayrollDeductionLimits } from "@/lib/payroll-deduction-guard";
import {
  applySelectedAttendanceDiffs,
  attendanceSnapshot,
  diffPayrollAttendance,
  type PayrollAttendanceDiff,
  type PayrollAttendanceSnapshotEntry,
} from "@/lib/payroll-attendance-refresh";
import {
  effectiveRateForMonth,
  effectiveRateOnDate,
  normalizeSalaryHistory,
  type SalaryHistoryRecord,
} from "@/lib/salary-history";

interface Props {
  employees: Employee[];
  advances: AdvanceTx[];
  onSave: (batch: PayrollBatch) => Promise<void>;
  onDelete: (id: string) => void;
  onStatus: (id: string, status: PayrollBatchStatus) => Promise<void>;
  canDelete: boolean;
  saving: boolean;
  notify: (msg: string, tone?: "ok" | "warn") => void;
  onNewEmployee?: () => void;
  defaultFoodDeduction: number;
  savingFoodDeductionDefault: boolean;
  onDefaultFoodDeductionChange: (value: number) => Promise<void>;
  canManageFoodDeductionDefault: boolean;
}

interface EmployeeSearchProps {
  employees: Employee[];
  locked: Set<string>;
  value: number | "";
  onPick: (value: string) => void;
}

interface RefreshReview {
  batch: PayrollBatch;
  current: PayrollAttendanceSnapshotEntry[];
  diffs: PayrollAttendanceDiff[];
}

function EmployeeSearchSelect({ employees, locked, value, onPick }: EmployeeSearchProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef(new Map<number, HTMLButtonElement>());
  const listRef = useRef<HTMLDivElement | null>(null);
  const selectedButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = useRef(false);
  const [rect, setRect] = useState<{
    top: number;
    left: number;
    width: number;
    position: "absolute" | "fixed";
  } | null>(null);
  const selected = employees.find((e) => String(e.id) === String(value));

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = boxRef.current?.getBoundingClientRect();
      if (!r) return;
      const dialog = boxRef.current?.closest<HTMLElement>('[role="dialog"]');
      if (dialog) {
        const dialogRect = dialog.getBoundingClientRect();
        setRect({
          top: r.bottom - dialogRect.top - dialog.clientTop + 4,
          left: r.left - dialogRect.left - dialog.clientLeft,
          width: Math.max(r.width, 240),
          position: "absolute",
        });
      } else {
        setRect({
          top: r.bottom + 4,
          left: r.left,
          width: Math.max(r.width, 240),
          position: "fixed",
        });
      }
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return employees
      .filter(
        (e) =>
          !q ||
          e.name.toLowerCase().includes(q) ||
          e.trade.toLowerCase().includes(q) ||
          String(e.id_number ?? "")
            .toLowerCase()
            .includes(q) ||
          String(e.id).includes(q),
      )
      .slice(0, 40);
  }, [employees, query]);
  const selectableResults = useMemo(
    () => results.filter((e) => !locked.has(String(e.id))),
    [results, locked],
  );

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const highlighted = selectableResults[highlightedIndex];
    const listElement = listRef.current;
    const optionElement = highlighted ? optionRefs.current.get(highlighted.id) : null;
    if (listElement && optionElement) {
      const listRect = listElement.getBoundingClientRect();
      const optionRect = optionElement.getBoundingClientRect();
      if (optionRect.top < listRect.top) {
        listElement.scrollTop -= listRect.top - optionRect.top;
      } else if (optionRect.bottom > listRect.bottom) {
        listElement.scrollTop += optionRect.bottom - listRect.bottom;
      }
    }
  }, [open, highlightedIndex, selectableResults]);

  useEffect(() => {
    if (restoreFocus.current && selected && !open) {
      restoreFocus.current = false;
      selectedButtonRef.current?.focus();
    }
  }, [open, selected]);

  const chooseEmployee = (employeeId: number) => {
    restoreFocus.current = true;
    onPick(String(employeeId));
    setOpen(false);
    setQuery("");
  };

  if (selected && !open) {
    return (
      <div className="flex min-w-47.5 items-center justify-between gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs">
        <span className="font-semibold text-navy">
          {selected.name}{" "}
          <span className="font-normal text-slate-400">
            — ID {selected.id_number || selected.id} · {selected.trade}
          </span>
        </span>
        <button
          ref={selectedButtonRef}
          type="button"
          title="Change employee"
          onClick={() => {
            setQuery("");
            setOpen(true);
          }}
          className="text-slate-400 hover:text-gold-dark"
        >
          <Search size={13} />
        </button>
      </div>
    );
  }

  const list = (
    <div
      ref={listRef}
      onMouseDown={(event) => event.preventDefault()}
      style={
        rect
          ? {
              position: rect.position,
              top: rect.top,
              left: rect.left,
              width: rect.width,
            }
          : undefined
      }
      className="employee-picker-sheet z-[70] max-h-64 overflow-auto rounded-md border border-border bg-card shadow-xl"
    >
      {results.length === 0 ? (
        <p className="px-3 py-2 text-[11px] text-slate-400">No matching employee.</p>
      ) : (
        results.map((e) => {
          const isLocked = locked.has(String(e.id));
          return (
            <button
              key={e.id}
              type="button"
              ref={(element) => {
                if (element) optionRefs.current.set(e.id, element);
                else optionRefs.current.delete(e.id);
              }}
              disabled={isLocked}
              onClick={() => chooseEmployee(e.id)}
              className={`flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-navy-soft disabled:cursor-not-allowed disabled:opacity-45 ${
                selectableResults[highlightedIndex]?.id === e.id ? "bg-navy-soft" : ""
              }`}
              aria-selected={selectableResults[highlightedIndex]?.id === e.id}
            >
              <span className="font-semibold text-navy">
                {e.name}{" "}
                <span className="font-normal text-slate-400">
                  — ID {e.id_number || e.id} · {e.trade}
                </span>
              </span>
              {isLocked && (
                <span className="flex items-center gap-1 text-[10px] font-bold uppercase text-warn">
                  <CheckCircle2 size={10} /> paid
                </span>
              )}
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <div ref={boxRef} className="relative min-w-47.5">
      <Search
        size={13}
        className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400"
      />
      <input
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() =>
          setTimeout(() => {
            const activeElement = document.activeElement;
            if (
              !boxRef.current?.contains(activeElement) &&
              !listRef.current?.contains(activeElement)
            ) {
              setOpen(false);
            }
          }, 150)
        }
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setHighlightedIndex((index) =>
              selectableResults.length
                ? index < 0 || index >= selectableResults.length - 1
                  ? 0
                  : index + 1
                : -1,
            );
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setHighlightedIndex((index) =>
              selectableResults.length
                ? index <= 0
                  ? selectableResults.length - 1
                  : index - 1
                : -1,
            );
          } else if (e.key === "Enter") {
            e.preventDefault();
            const employee =
              selectableResults[highlightedIndex] ??
              (highlightedIndex === -1 ? selectableResults[0] : undefined);
            if (employee) {
              chooseEmployee(employee.id);
            }
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        placeholder="Search name, trade or ID…"
        className={inputSm + " w-full pl-7"}
      />
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          list,
          boxRef.current?.closest<HTMLElement>('[role="dialog"]') ?? document.body,
        )}
    </div>
  );
}

function empIdLabel(employees: Employee[], id: number | "") {
  if (id === "") return "—";
  const e = employees.find((x) => String(x.id) === String(id));
  return e?.id_number?.trim() ? e.id_number.trim() : "Not Assigned";
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return fallback;
}

const emptyLine = (): PayrollLine => ({
  employee_id: "",
  foreman: "",
  hours: "",
  rate: "",
  food_deduction: "",
  prev_advance: "",
  new_advance: "",
  other_deduction: "",
  net_salary: 0,
  paid: "",
});

const numericFields = [
  ["hours", "Hours", true],
  ["rate", "Rate", true],
  ["food_deduction", "Food deduction", false],
  ["prev_advance", "Adv deduction", false],
  ["new_advance", "New advance", false],
  ["other_deduction", "Other deduction", false],
  ["paid", "Paid", false],
] as const;

function lineHasValues(line: PayrollLine) {
  return (
    Boolean(line.foreman.trim()) ||
    numericFields.some(([field]) => String(line[field] ?? "").trim() !== "")
  );
}

function validateBatch(
  draft: PayrollBatch,
  month: string,
  employees: Employee[],
  carryForward: (employeeId: number | string) => number,
  locked: Set<string>,
  policy = PAYROLL_POLICY,
) {
  const errors: string[] = [];
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    errors.push("Select a valid payroll month.");
  }
  if (!draft.site.trim()) errors.push("Enter a site or project name.");

  const selectedIds = new Set<string>();
  let selectedCount = 0;
  draft.lines.forEach((line, index) => {
    const row = index + 1;
    if (line.employee_id === "") {
      if (lineHasValues(line)) errors.push(`Line ${row}: choose an employee or remove this line.`);
      return;
    }

    selectedCount += 1;
    const employeeId = String(line.employee_id);
    const employee = employees.find((item) => String(item.id) === employeeId);
    if (!employee) errors.push(`Line ${row}: the selected employee no longer exists.`);
    else {
      if (employee.status !== "Active") {
        errors.push(`Line ${row}: ${employee.name} is not active.`);
      }
      if (toNum(line.rate) <= 0) {
        errors.push(`Line ${row}: employee payroll rate must be greater than zero.`);
      }
    }
    if (selectedIds.has(employeeId)) {
      errors.push(`Line ${row}: this employee is listed more than once.`);
    }
    selectedIds.add(employeeId);
    if (locked.has(employeeId)) {
      errors.push(
        `Line ${row}: this employee is already in another batch for ${monthLabel(month)}.`,
      );
    }

    numericFields.forEach(([field, label, required]) => {
      const raw = String(line[field] ?? "").trim();
      if (!raw) {
        if (required) errors.push(`Line ${row}: enter ${label.toLowerCase()}.`);
        return;
      }
      const amount = Number(raw);
      if (!Number.isFinite(amount)) {
        errors.push(`Line ${row}: ${label.toLowerCase()} must be a valid number.`);
      } else if (amount < 0) {
        errors.push(`Line ${row}: ${label.toLowerCase()} cannot be negative.`);
      }
    });

    const gross = lineGross(line);
    const deductions =
      toNum(line.food_deduction) + toNum(line.prev_advance) + toNum(line.other_deduction);
    if (deductions > gross + 0.001) errors.push(`Line ${row}: deductions exceed gross pay.`);
    if (
      toNum(line.overtime_hours) > 0 &&
      (line.overtime_multiplier ?? policy.overtimeMultiplier) === null
    ) {
      errors.push(`Line ${row}: configure the overtime multiplier before saving overtime pay.`);
    }
    if (toNum(line.paid) > toNum(line.net_salary) + 0.001) {
      errors.push(`Line ${row}: paid amount exceeds net salary.`);
    }
    if (employee) {
      const availableAdvance = carryForward(employee.id) + toNum(line.new_advance);
      if (toNum(line.prev_advance) > availableAdvance + 0.001) {
        errors.push(`Line ${row}: adv deduction exceeds the outstanding advance.`);
      }
    }
  });

  if (!selectedCount) errors.push("Add at least one employee before saving.");
  return errors;
}

export function PayrollTab({
  employees,
  advances,
  onSave,
  onDelete,
  onStatus,
  canDelete,
  saving,
  notify,
  onNewEmployee,
  defaultFoodDeduction,
}: Props) {
  const [month, setMonth] = useState(currentPayrollMonth);
  const [generationSite, setGenerationSite] = useState("");
  const [snapshotDate, setSnapshotDate] = useState(() => new Date().toISOString().slice(0, 10));
  // A past payroll month is judged by where people were assigned at that month's end, not today.
  useEffect(() => {
    const [year = 0, monthNumber = 0] = month.split("-").map(Number);
    if (!year || !monthNumber) return;
    const monthEnd = `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
    const today = new Date().toISOString().slice(0, 10);
    setSnapshotDate(monthEnd < today ? monthEnd : today);
  }, [month]);
  const isMissingPayrollSettingsError = (
    error: { code?: string; message?: string; status?: number } | null,
  ) =>
    !error ||
    error.code === "PGRST116" ||
    error.code === "42P01" ||
    error.status === 404 ||
    /payroll_settings|does not exist|not found/i.test(error.message ?? "");

  const timesheetsQuery = useTimesheetsForMonth(month);
  const foodDeploymentsQuery = useQuery({
    queryKey: ["employee_site_assignments", "payroll-food", month],
    queryFn: () =>
      fetchAllPages<FoodDeployment>(() =>
        dbAny
          .from("employee_site_assignments")
          .select(
            "id,employee_id,site,foreman,project_id,foreman_user_id,effective_from,effective_to",
          ),
      ),
  });
  const foodDeployments = foodDeploymentsQuery.data ?? [];
  const projectsQuery = useProjects(true);
  const foremenQuery = useActiveForemen();
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const timesheets = useMemo(() => timesheetsQuery.data ?? [], [timesheetsQuery.data]);
  const monthAttendanceSnapshot = useMemo(
    () =>
      attendanceSnapshot(
        timesheets
          .filter((entry) => entry.work_date.startsWith(`${month}-`))
          .map((entry) => ({
            employee_id: entry.employee_id,
            work_date: entry.work_date,
            status: entry.status,
            regular_hours: Number(entry.regular_hours ?? 0),
            overtime_hours: Number(entry.overtime_hours ?? 0),
            site: entry.site,
            project_id: entry.project_id ?? null,
            foreman: entry.foreman ?? "",
          })),
      ),
    [month, timesheets],
  );
  const foodBreakdown = (line: PayrollLine) => {
    const id = Number(line.employee_id);
    if (!id || !draft) return null;
    const emp = employees.find((e) => e.id === id);
    let days: string[] = [];
    try {
      days = calendarSiteFoodDays(
        month,
        draft.site,
        timesheets.filter((e) => e.employee_id === id),
        foodDeployments.filter((e) => e.employee_id === id),
        toNum(emp?.default_food_deduction ?? defaultFoodDeduction),
      );
    } catch {
      return null;
    }
    const nums = days.map((d) => Number(d.slice(-2)));
    const ranges: string[] = [];
    for (let i = 0; i < nums.length; i++) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === (nums[j] ?? 0) + 1) j++;
      ranges.push(i === j ? `${nums[i]}` : `${nums[i]}–${nums[j]}`);
      i = j;
    }
    return { count: days.length, ranges: ranges.join(", ") || "none", amount: days.length };
  };
  const timesheetsLoading = timesheetsQuery.isLoading;
  const timesheetsError =
    timesheetsQuery.error instanceof Error ? timesheetsQuery.error.message : "";
  const projectsError = projectsQuery.error instanceof Error ? projectsQuery.error.message : "";
  // Generation reuses the latest earlier deduction; the visible list stays month-filtered.
  const batchesQuery = useBatches();
  const batches = useMemo(() => batchesQuery.data ?? [], [batchesQuery.data]);
  const payrollSettingsQuery = useQuery({
    queryKey: ["payroll_settings"],
    queryFn: async (): Promise<{ overtime_multiplier: number | null }> => {
      const { data, error } = await dbAny
        .from("payroll_settings")
        .select("overtime_multiplier")
        .eq("singleton", true)
        .maybeSingle();
      if (error && !isMissingPayrollSettingsError(error)) throw error;
      return (
        (data as { overtime_multiplier: number | null } | null) ?? {
          overtime_multiplier: null,
        }
      );
    },
  });
  const payrollPolicy = useMemo(
    () => ({
      ...PAYROLL_POLICY,
      overtimeMultiplier: payrollSettingsQuery.data?.overtime_multiplier ?? null,
    }),
    [payrollSettingsQuery.data],
  );
  const salaryHistoryQuery = useQuery({
    queryKey: ["employee_salary_history"],
    queryFn: async (): Promise<SalaryHistoryRecord[]> => {
      try {
        const data = await fetchAllPages(() => dbAny.from("employee_salary_history").select("*"));
        return normalizeSalaryHistory(data);
      } catch (error) {
        // Never block payroll on salary history; fall back to current hourly rates.
        console.warn("Salary history unavailable, using current hourly rates:", error);
        return [];
      }
    },
  });
  const salaryHistory = salaryHistoryQuery.data ?? [];
  const advanceBalancesQuery = useCurrentPayrollAdvanceBalances(month);
  const historicalAdvanceBalances = useMemo(
    () =>
      new Map((advanceBalancesQuery.data ?? []).map((entry) => [entry.employee_id, entry.balance])),
    [advanceBalancesQuery.data],
  );
  const carryForward = useCallback(
    (employeeId: number | string) =>
      currentAdvanceEntryBalance(
        employeeId,
        historicalAdvanceBalances.get(Number(employeeId)) ?? 0,
        advances,
      ),
    [advances, historicalAdvanceBalances, month],
  );
  const [draft, setDraft] = useState<PayrollBatch | null>(null);
  const [viewingBatch, setViewingBatch] = useState<PayrollBatch | null>(null);
  const [refreshReview, setRefreshReview] = useState<RefreshReview | null>(null);
  const [refreshSelection, setRefreshSelection] = useState<Set<string>>(new Set());
  const [refreshEmployeeFilter, setRefreshEmployeeFilter] = useState("");
  const [refreshSiteFilter, setRefreshSiteFilter] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [foremanLine, setForemanLine] = useState<number | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const monthOptions = useMemo(
    () =>
      [
        ...new Set([
          ...payrollMonthOptions(),
          ...timesheets.map((entry) => entry.work_date.slice(0, 7)),
        ]),
      ].sort(),
    [timesheets],
  );
  const monthBatches = useMemo(() => batches.filter((b) => b.month === month), [batches, month]);
  const monthTimesheetSites = useMemo(
    () =>
      [
        ...new Set(
          [
            ...projects.map((project) => project.name.trim()),
            ...timesheets
              .filter((entry) => entry.work_date.startsWith(`${month}-`))
              .map((entry) => entry.site.trim()),
          ].filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [month, projects, timesheets],
  );
  const monthSummary = useMemo(
    () =>
      monthBatches.reduce(
        (summary, batch) => {
          batch.lines.forEach((line) => {
            summary.net += toNum(line.net_salary);
            summary.paid += toNum(line.paid);
          });
          return summary;
        },
        { employees: payrollEmployeeCount(monthBatches), net: 0, paid: 0 },
      ),
    [monthBatches],
  );

  const locked = useMemo(
    () => lockedEmployeeIds(batches, month, draft?.id ?? null, draft ? draft.site : generationSite),
    [batches, month, draft?.id, draft?.site, generationSite],
  );

  const availableAdvance = useCallback(
    (employeeId: number | string, batchId: string | null = draft?.id ?? null) =>
      remainingAdvanceForBatch(batches, employeeId, month, batchId, carryForward(employeeId)),
    [batches, month, draft?.id, carryForward],
  );

  const foodDeductionForEmployee = (employeeId: number) => {
    const employee = employees.find((item) => item.id === employeeId);
    // Zero is an explicit opt-out in the employee form, not an unset default.
    return monthlyCalendarFood(
      month,
      toNum(employee?.default_food_deduction ?? defaultFoodDeduction),
    );
  };

  const foremen = useMemo(() => {
    return [...(foremenQuery.data ?? [])].sort((a, b) =>
      (a.full_name || a.email || "").localeCompare(b.full_name || b.email || ""),
    );
  }, [foremenQuery.data]);

  const updateProject = (projectId: string) => {
    const project = projects.find((item) => item.id === projectId);
    const assignedForeman = project?.foreman_user_id
      ? foremen.find((foreman) => foreman.user_id === project.foreman_user_id)
      : undefined;
    setDraft((current) =>
      current
        ? {
            ...current,
            project_id: project?.id ?? null,
            site: project?.name ?? "",
            foreman_user_id: assignedForeman?.user_id ?? null,
            foreman: assignedForeman?.full_name ?? assignedForeman?.email ?? "",
          }
        : current,
    );
  };

  useEffect(() => {
    setDraft(null);
    setForemanLine(null);
  }, [month]);

  const startNew = () => {
    setImportErrors([]);
    setSubmitError("");
    setDraft({ id: "", month, site: "", foreman: "", status: "DRAFT", lines: [emptyLine()] });
  };

  const [preview, setPreview] = useState<{
    month: string;
    site: string;
    lines: PayrollLine[];
  } | null>(null);
  const [coverageOpen, setCoverageOpen] = useState(false);
  // Workers with attendance who are in no saved batch for the month (and not in the open preview).
  const coverage = useMemo(
    () =>
      comparePayrollCoverage({
        month,
        entries: timesheets,
        batches: monthBatches,
        site: generationSite,
        ...(preview && preview.month === month ? { previewLines: preview.lines } : {}),
      }),
    [month, timesheets, monthBatches, generationSite, preview],
  );
  const coverageIssues = coverage.missing + coverage.hoursDiffer;
  const generateFromTimesheets = (previewOnly = false) => {
    if (
      batchesQuery.error ||
      advanceBalancesQuery.error ||
      salaryHistoryQuery.error ||
      foodDeploymentsQuery.error
    ) {
      notify(
        `Could not load payroll safeguards: ${
          (
            batchesQuery.error ??
            advanceBalancesQuery.error ??
            salaryHistoryQuery.error ??
            foodDeploymentsQuery.error
          )?.message ?? "Unknown error"
        }`,
        "warn",
      );
      return;
    }
    if (
      batchesQuery.isLoading ||
      advanceBalancesQuery.isLoading ||
      salaryHistoryQuery.isLoading ||
      foodDeploymentsQuery.isPending
    ) {
      notify("Payroll safeguards are still loading. Try again in a moment.", "warn");
      return;
    }
    if (timesheetsError) {
      notify(`Could not load timesheets: ${timesheetsError}`, "warn");
      return;
    }
    if (timesheetsLoading) {
      notify("Timesheet data is still loading. Try again in a moment.", "warn");
      return;
    }
    const monthlyEntries = timesheets.filter((entry) =>
      entry.work_date.startsWith(`${month}-`),
    );
    if (!monthlyEntries.length) {
      notify(
        `No timesheet entries found for ${monthLabel(month)}${generationSite ? ` at ${generationSite}` : ""}.`,
        "warn",
      );
      return;
    }

    const totals = new Map<
      number,
      { regularHours: number; overtimeHours: number; foremen: Set<string> }
    >();
    const employeeOrder = attendanceEmployeeOrder(monthlyEntries);
    [...monthlyEntries].sort((a, b) => employeeOrder.indexOf(a.employee_id) - employeeOrder.indexOf(b.employee_id)).forEach((entry) => {
      if (entry.status !== "PRESENT" && entry.status !== "HALF_DAY") return;
      const total = totals.get(entry.employee_id) ?? {
        regularHours: 0,
        overtimeHours: 0,
        foremen: new Set<string>(),
      };
      // No overtime: every worked hour is paid at the regular rate.
      total.regularHours += Number(entry.regular_hours) + Number(entry.overtime_hours ?? 0);
      total.foremen.add(entry.foreman);
      totals.set(entry.employee_id, total);
    });

    let skipped = 0;
    const lines: PayrollLine[] = [];
    const inactive: string[] = [];
    const missingAssignments: string[] = [];
    const ambiguousAssignments: string[] = [];
    totals.forEach((total, employeeId) => {
      if (locked.has(String(employeeId))) {
        skipped += 1;
        return;
      }
      let assignment;
      try {
        assignment = resolvePayrollAssignment(
          foodDeployments.filter((entry) => entry.employee_id === employeeId).map((entry) => ({
            employee_id: Number(entry.employee_id),
            site: entry.site,
            foreman: entry.foreman ?? "",
            project_id: entry.project_id ?? null,
            foreman_user_id: entry.foreman_user_id ?? null,
            effective_from: entry.effective_from,
            effective_to: entry.effective_to,
          })),
          employeeId,
          snapshotDate,
          month,
          monthlyEntries,
        );
      } catch (error) {
        ambiguousAssignments.push(
          error instanceof Error ? error.message : `Employee ${employeeId}`,
        );
        return;
      }
      if (!assignment) {
        missingAssignments.push(`Employee ${employeeId}`);
        return;
      }
      if (
        generationSite &&
        (assignment.project_id
          ? projects.find((project) => project.name === generationSite)?.id !== assignment.project_id
          : !sameSite(assignment.site, generationSite))
      ) {
        return;
      }
      const employee = employees.find((item) => item.id === employeeId);
      if (!employee) {
        skipped += 1;
        return;
      }
      if (employee.status !== "Active") {
        inactive.push(employee.name);
        return;
      }
      const rateSegmentsByRate = new Map<number, { regularHours: number; overtimeHours: number }>();
      let missingRateDate: string | null = null;
      monthlyEntries
        .filter((entry) => entry.employee_id === employee.id)
        .forEach((entry) => {
          if (entry.status !== "PRESENT" && entry.status !== "HALF_DAY") return;
          const regularHours = Number(entry.regular_hours ?? 0) + Number(entry.overtime_hours ?? 0);
          const overtimeHours = 0;
          if (regularHours + overtimeHours <= 0) return;
          const rate =
            effectiveRateOnDate(employee.id, entry.work_date, salaryHistory) ??
            (Number(employee.hourly_rate) || undefined);
          if (rate === undefined || rate <= 0) {
            missingRateDate = entry.work_date;
            return;
          }
          const segment = rateSegmentsByRate.get(rate) ?? { regularHours: 0, overtimeHours: 0 };
          segment.regularHours += regularHours;
          segment.overtimeHours += overtimeHours;
          rateSegmentsByRate.set(rate, segment);
        });
      if (missingRateDate) {
        inactive.push(`${employee.name} (no recorded rate on ${missingRateDate})`);
        return;
      }
      const rateSegments = [...rateSegmentsByRate.entries()].map(([rate, hours]) => ({
        rate,
        ...hours,
      }));
      if (!rateSegments.length) return;
      const regularHours = rateSegments.reduce((sum, segment) => sum + segment.regularHours, 0);
      const overtimeHours = rateSegments.reduce((sum, segment) => sum + segment.overtimeHours, 0);
      const totalRateHours = regularHours + overtimeHours;
      const effectiveRate =
        rateSegments.reduce(
          (sum, segment) => sum + segment.rate * (segment.regularHours + segment.overtimeHours),
          0,
        ) / totalRateHours;
      if (total.overtimeHours > 0 && payrollPolicy.overtimeMultiplier === null) {
        return;
      }
      // Calendar-day food includes absent/weekoff days; advances still follow last active site.
      const employeeMonthEntries = timesheets.filter(
        (entry) => entry.employee_id === employeeId && entry.work_date.startsWith(`${month}-`),
      );
      const foodAlreadyThisMonth = monthBatches
        .filter((batch) => batch.id !== draft?.id)
        .flatMap((batch) => batch.lines)
        .filter((line) => Number(line.employee_id) === employeeId)
        .reduce((sum, line) => sum + toNum(line.food_deduction), 0);
      const monthlyFood = foodDeductionForEmployee(employeeId);
      // Never deduct more food across all site batches than the monthly amount.
      const foodDeduction = Math.max(
        0,
        Math.min(
          calendarSiteFood(
            month,
            generationSite,
            employeeMonthEntries,
            foodDeployments.filter((entry) => entry.employee_id === employeeId),
            monthlyFood,
          ),
          monthlyFood - foodAlreadyThisMonth,
        ),
      );
      const isLastSite =
        !generationSite || sameSite(advanceRecoverySite(month, employeeMonthEntries,
          foodDeployments.filter((entry) => entry.employee_id === employeeId),
          [generationSite, ...monthBatches.filter((batch) => batch.lines.some((line) => Number(line.employee_id) === employeeId)).map((batch) => batch.site)]), generationSite);
      const pendingAdvance = availableAdvance(employeeId);
      const grossEstimate = calculatePayroll({
        regularHours,
        overtimeHours,
        rate: effectiveRate,
        rateSegments,
        allowances: 0,
        deductions: 0,
        advanceRecovery: 0,
        policy: payrollPolicy,
      }).grossPay;
      const advanceDeduction = siteAdvanceDeduction({
        pendingAdvance,
        grossSitePay: grossEstimate,
        proratedFood: foodDeduction,
        isLastSite,
      });
      const finalCalculation = calculatePayroll({
        regularHours,
        overtimeHours,
        rate: effectiveRate,
        rateSegments,
        allowances: 0,
        deductions: foodDeduction,
        advanceRecovery: advanceDeduction,
        policy: payrollPolicy,
      });
      const line: PayrollLine = {
        employee_id: employee.id,
        foreman: assignment.foreman || (total.foremen.size === 1 ? ([...total.foremen][0] ?? "") : "Multiple foremen"),
        foreman_user_id:
          assignment.foreman_user_id ??
          (total.foremen.size === 1
            ? (foremen.find((item) => item.full_name === [...total.foremen][0])?.user_id ?? null)
            : null),
        hours: Number((total.regularHours + total.overtimeHours).toFixed(3)),
        rate: effectiveRate,
        rate_segments: rateSegments,
        food_deduction: foodDeduction,
        sort_order: lines.length,
        prev_advance: advanceDeduction || "",
        new_advance: 0,
        other_deduction: 0,
        net_salary: finalCalculation.netPay,
        paid: 0,
        calculation_version: PAYROLL_CALCULATION_VERSION,
        overtime_multiplier: payrollPolicy.overtimeMultiplier,
        regular_hours: finalCalculation.regularHours,
        overtime_hours: finalCalculation.overtimeHours,
        regular_pay: finalCalculation.regularPay,
        overtime_pay: finalCalculation.overtimePay,
        allowances: finalCalculation.allowances,
        gross_pay: finalCalculation.grossPay,
        deductions: finalCalculation.deductions,
        advance_recovery: finalCalculation.advanceRecovery,
        net_pay: finalCalculation.netPay,
        actual_site_breakdown: consolidateEmployeeMonthAttendance(
          monthlyEntries,
          employeeId,
          month,
        ).siteBreakdown,
        days_worked: new Set(
          monthlyEntries
            .filter(
              (entry) =>
                entry.employee_id === employeeId &&
                (entry.status === "PRESENT" || entry.status === "HALF_DAY"),
            )
            .map((entry) => entry.work_date),
        ).size,
        site: assignment.site,
      };
      lines.push(line);
    });

    const blockedByOvertimePolicy = [...totals.values()].some(
      (total) => total.overtimeHours > 0 && payrollPolicy.overtimeMultiplier === null,
    );
    if (blockedByOvertimePolicy) {
      notify(
        "Payroll was not generated because attendance includes overtime and no overtime multiplier is configured.",
        "warn",
      );
      return;
    }

    if (!lines.length) {
      notify(
        "All employees with timesheets are already included in another payroll batch.",
        "warn",
      );
      return;
    }

    const batchSite = generationSite || "Multiple sites";
    if (previewOnly) {
      setPreview({ month, site: generationSite || "All sites", lines });
      return;
    }
    setPreview(null);
    setImportErrors([]);
    setSubmitError("");
    const employeesWithAttendance = new Set(
      timesheets
        .filter((entry) => entry.work_date.startsWith(`${month}-`))
        .map((entry) => entry.employee_id),
    );
    const missingAttendance = employees.filter(
      (employee) => employee.status === "Active" && !employeesWithAttendance.has(employee.id),
    ).length;
    setDraft({
      id: "",
      month,
      site: batchSite,
      project_id: generationSite
        ? (projects.find((project) => project.name === generationSite)?.id ?? null)
        : null,
      foreman: "",
      status: "DRAFT",
      lines,
      attendance_snapshot: monthAttendanceSnapshot,
    });
    notify(
      `${lines.length} employee payroll line(s) generated${generationSite ? ` for ${generationSite}` : ""} for review.${skipped ? ` ${skipped} already included or unavailable employee(s) skipped.` : ""}${missingAttendance ? ` ${missingAttendance} active employee(s) had no recorded attendance and were not added.` : ""}${missingAssignments.length ? ` ${missingAssignments.length} employee(s) had no assignment snapshot and were not added.` : ""}${ambiguousAssignments.length ? ` ${ambiguousAssignments.length} employee(s) had ambiguous assignments and were not added.` : ""}${inactive.length ? ` ${inactive.length} inactive or unconfigured employee(s) need review.` : ""}`,
      skipped || missingAttendance > 0 || missingAssignments.length > 0 || ambiguousAssignments.length > 0 || inactive.length > 0 ? "warn" : "ok",
    );
  };

  const beginRefresh = async (batch: PayrollBatch) => {
    if (!batch.attendance_snapshot) {
      notify(
        "This batch was created before attendance tracking. Use Edit to review it, or delete and regenerate it.",
        "warn",
      );
      return;
    }
    if (
      !canDelete ||
      !["DRAFT", "REVIEW"].includes(batch.status) ||
      isPayrollBatchFinalized(batch)
    ) {
      notify("Only unfinalized Draft or Review payroll batches can be refreshed; paid employees remain protected.", "warn");
      return;
    }
    if (
      batchesQuery.error ||
      advanceBalancesQuery.error ||
      payrollSettingsQuery.error ||
      foodDeploymentsQuery.error
    ) {
      notify("Could not load payroll safeguards required to refresh this batch.", "warn");
      return;
    }
    if (
      batchesQuery.isLoading ||
      advanceBalancesQuery.isLoading ||
      payrollSettingsQuery.isLoading ||
      foodDeploymentsQuery.isPending
    ) {
      notify("Payroll safeguards are still loading. Try again in a moment.", "warn");
      return;
    }
    try {
      const currentRows = await fetchAllPages<PayrollAttendanceSnapshotEntry>(() =>
        dbAny
          .from("timesheets")
          .select(
            "employee_id,work_date,status,regular_hours,overtime_hours,site,project_id,foreman",
          )
          .gte("work_date", `${batch.month}-01`)
          .lt("work_date", `${nextPayrollMonth(batch.month)}-01`),
      );
      const current = attendanceSnapshot(currentRows);
      const paidEmployeeIds = new Set(
        monthBatches.flatMap((item) => item.lines.map((line) => Number(line.employee_id))),
      );
      const protectedIds = new Set(monthBatches.flatMap((item) => item.lines.filter((line) => isPayrollBatchFinalized(item) || hasLinePayment(line)).map((line) => Number(line.employee_id))));
      const diffs = diffPayrollAttendance(batch.attendance_snapshot, current, paidEmployeeIds).filter((diff) => !protectedIds.has(diff.employeeId));
      setRefreshReview({ batch, current, diffs });
      setRefreshSelection(new Set());
      setRefreshEmployeeFilter("");
      setRefreshSiteFilter("");
    } catch (error) {
      notify(
        error instanceof Error
          ? `Could not compare attendance: ${error.message}`
          : "Could not compare attendance.",
        "warn",
      );
    }
  };

  const refreshAllBatches = async () => {
    const [attendanceResult, batchResult] = await Promise.all([timesheetsQuery.refetch(), batchesQuery.refetch()]);
    if (attendanceResult.error || batchResult.error) {
      notify("Could not reload attendance and payroll. Please retry.", "warn");
      return;
    }
    const freshBatches = (batchResult.data ?? []).filter((b) => b.month === month);
    const freshSnapshot = attendanceSnapshot((attendanceResult.data ?? []).map((entry) => ({
      employee_id: entry.employee_id, work_date: entry.work_date, status: entry.status,
      regular_hours: Number(entry.regular_hours ?? 0), overtime_hours: Number(entry.overtime_hours ?? 0),
      site: entry.site, project_id: entry.project_id ?? null, foreman: entry.foreman,
    })));
    const paidIds = new Set(
      freshBatches.flatMap((item) => item.lines.map((line) => Number(line.employee_id))),
    );
    const protectedIds = new Set(freshBatches.flatMap((item) => item.lines.filter((line) => isPayrollBatchFinalized(item) || hasLinePayment(line)).map((line) => Number(line.employee_id))));
    const editable = freshBatches.filter(
      (b) => ["DRAFT", "REVIEW"].includes(b.status) && !isPayrollBatchFinalized(b),
    );
    const changed = editable.find(
      (b) =>
        b.attendance_snapshot &&
        diffPayrollAttendance(b.attendance_snapshot, freshSnapshot, paidIds).some((diff) => !protectedIds.has(diff.employeeId)),
    );
    if (changed) return beginRefresh(changed);
    const noSnapshot = editable.filter((b) => !b.attendance_snapshot).length;
    notify(
      noSnapshot
        ? `All batches refreshed. ${noSnapshot} older batch(es) have no saved attendance copy — use Edit to review them, or regenerate.`
        : "All batches checked. No editable attendance changes found; paid employees remain protected.",
      noSnapshot ? "warn" : "ok",
    );
  };

  const applyRefresh = async () => {
    if (!refreshReview || !refreshSelection.size) return;
    const selectedDiffs = refreshReview.diffs.filter((diff) => refreshSelection.has(diff.id));
    const affectedEmployeeIds = new Set(selectedDiffs.map((diff) => diff.employeeId));
    const plans: Array<{
      batch: PayrollBatch;
      lines: PayrollLine[];
      snapshot: PayrollAttendanceSnapshotEntry[];
    }> = [];
    const plannedBatchIds = new Set<string>();

    try {
      const protectedIds = new Set(monthBatches.flatMap((item) => item.lines.filter((line) => isPayrollBatchFinalized(item) || hasLinePayment(line)).map((line) => Number(line.employee_id))));
      if ([...affectedEmployeeIds].some((id) => protectedIds.has(id))) throw new Error("Paid employees cannot be refreshed. Reload the batch and select unpaid employees only.");
      for (const batch of monthBatches) {
        if (!batch.attendance_snapshot) continue;
        const snapshot = applySelectedAttendanceDiffs(
          batch.attendance_snapshot,
          refreshReview.current,
          refreshReview.diffs,
          refreshSelection,
        );
        const relevant = [...affectedEmployeeIds].some((employeeId) => {
          const hadAttendance = batch.attendance_snapshot!.some(
            (entry) => entry.employee_id === employeeId && attendanceBelongsToBatch(entry, batch),
          );
          const hasAttendance = snapshot.some(
            (entry) => entry.employee_id === employeeId && attendanceBelongsToBatch(entry, batch),
          );
          return (
            hadAttendance ||
            hasAttendance ||
            batch.lines.some((line) => Number(line.employee_id) === employeeId)
          );
        });
        if (!relevant) continue;
        if (
          !canDelete ||
          !["DRAFT", "REVIEW"].includes(batch.status) ||
          isPayrollBatchFinalized(batch)
        ) {
          throw new Error(
            `Attendance changes affect ${batch.site} payroll, which must be unfinalized and in Draft or Review before it can be refreshed.`,
          );
        }

        const lines = [...batch.lines];
        for (const employeeId of affectedEmployeeIds) {
          const employee = employees.find((item) => item.id === employeeId);
          if (!employee || employee.status !== "Active") continue;
          const index = lines.findIndex((line) => Number(line.employee_id) === employeeId);
          const oldLine = index >= 0 ? lines[index]! : undefined;
          const entries = snapshot.filter(
            (entry) =>
              entry.employee_id === employeeId &&
              attendanceBelongsToBatch(entry, batch) &&
              (entry.status === "PRESENT" || entry.status === "HALF_DAY"),
          );
          const rateSegmentsByRate = new Map<number, number>();
          let missingRateDate: string | null = null;
          let hours = 0;
          entries.forEach((entry) => {
            const entryHours = entry.regular_hours + entry.overtime_hours;
            if (entryHours <= 0) return;
            const rate =
              effectiveRateOnDate(employee.id, entry.work_date, salaryHistory) ??
              (Number(employee.hourly_rate) || undefined);
            if (rate === undefined || rate <= 0) {
              missingRateDate = entry.work_date;
              return;
            }
            hours += entryHours;
            rateSegmentsByRate.set(rate, (rateSegmentsByRate.get(rate) ?? 0) + entryHours);
          });
          if (missingRateDate)
            throw new Error(`${employee.name} has no recorded rate on ${missingRateDate}.`);
          if (hours <= 0) {
            if (index >= 0) lines.splice(index, 1);
            continue;
          }
          const rateSegments = [...rateSegmentsByRate].map(([rate, regularHours]) => ({
            rate,
            regularHours,
            overtimeHours: 0,
          }));
          const effectiveRate =
            rateSegments.reduce((sum, segment) => sum + segment.rate * segment.regularHours, 0) /
            hours;
          const foodDeduction = oldLine
            ? toNum(oldLine.food_deduction)
            : Math.max(
                0,
                Math.min(
                  calendarSiteFood(
                    batch.month,
                    batch.site,
                    snapshot.filter((entry) => entry.employee_id === employeeId),
                    foodDeployments.filter((entry) => entry.employee_id === employeeId),
                    foodDeductionForEmployee(employeeId),
                  ),
                  foodDeductionForEmployee(employeeId) -
                    monthBatches
                      .filter((item) => item.id !== batch.id)
                      .flatMap((item) => item.lines)
                      .filter((line) => Number(line.employee_id) === employeeId)
                      .reduce((sum, line) => sum + toNum(line.food_deduction), 0),
                ),
              );
          const allowances = toNum(oldLine?.allowances);
          const otherDeduction = toNum(oldLine?.other_deduction);
          const gross = calculatePayroll({
            regularHours: hours,
            overtimeHours: 0,
            rate: effectiveRate,
            rateSegments,
            allowances,
            deductions: 0,
            advanceRecovery: 0,
            policy: payrollPolicy,
          }).grossPay;
          const prevAdvance = oldLine
            ? toNum(oldLine.prev_advance)
            : sameSite(
                  advanceRecoverySite(batch.month, snapshot.filter((entry) => entry.employee_id === employeeId),
                    foodDeployments.filter((entry) => entry.employee_id === employeeId),
                    [batch.site, ...monthBatches.filter((item) => item.lines.some((line) => Number(line.employee_id) === employeeId)).map((item) => item.site)]),
                  batch.site,
                )
              ? Math.min(
                  availableAdvance(employeeId, batch.id),
                  Math.max(0, gross - foodDeduction - otherDeduction),
                )
              : 0;
          const calculation = calculatePayroll({
            regularHours: hours,
            overtimeHours: 0,
            rate: effectiveRate,
            rateSegments,
            allowances,
            deductions: foodDeduction + otherDeduction,
            advanceRecovery: toNum(prevAdvance),
            policy: payrollPolicy,
          });
          const foremenForEmployee = new Set(entries.map((entry) => entry.foreman).filter(Boolean));
          const sitesForEmployee = new Set(
            entries.map((entry) => entry.site.trim()).filter(Boolean),
          );
          const refreshedLine: PayrollLine = {
            ...(oldLine ?? {}),
            employee_id: employeeId,
            foreman:
              foremenForEmployee.size === 1
                ? [...foremenForEmployee][0]!
                : (oldLine?.foreman ?? "Multiple foremen"),
            foreman_user_id: oldLine?.foreman_user_id ?? null,
            hours,
            rate: effectiveRate,
            rate_segments: rateSegments,
            food_deduction: foodDeduction,
            prev_advance: prevAdvance,
            new_advance: oldLine?.new_advance ?? 0,
            other_deduction: otherDeduction,
            net_salary: calculation.netPay,
            paid: oldLine?.paid ?? 0,
            calculation_version: PAYROLL_CALCULATION_VERSION,
            overtime_multiplier: payrollPolicy.overtimeMultiplier,
            regular_hours: calculation.regularHours,
            overtime_hours: calculation.overtimeHours,
            regular_pay: calculation.regularPay,
            overtime_pay: calculation.overtimePay,
            allowances: calculation.allowances,
            gross_pay: calculation.grossPay,
            deductions: calculation.deductions,
            advance_recovery: calculation.advanceRecovery,
            net_pay: calculation.netPay,
            days_worked: new Set(entries.map((entry) => entry.work_date)).size,
            site: sitesForEmployee.size === 1 ? [...sitesForEmployee][0]! : "Multiple sites",
          };
          if (index >= 0) lines[index] = refreshedLine;
          else lines.push(refreshedLine);
        }
        plans.push({ batch, lines, snapshot });
        plannedBatchIds.add(batch.id);
      }

      if (!plans.length)
        throw new Error("No editable payroll batch matches the selected attendance changes.");

      for (const employeeId of affectedEmployeeIds) {
        const employeePlans = plans.filter((plan) =>
          plan.lines.some((line) => Number(line.employee_id) === employeeId),
        );
        const effectiveSnapshot =
          plans.find((plan) => plan.snapshot.some((entry) => entry.employee_id === employeeId))
            ?.snapshot ?? refreshReview.current;
        const attendanceForEmployee = effectiveSnapshot.filter(
          (entry) =>
            entry.employee_id === employeeId &&
            (entry.status === "PRESENT" || entry.status === "HALF_DAY"),
        );
        const lastSite = lastActiveSite(attendanceForEmployee);
        const hasCurrentHours = attendanceForEmployee.some(
          (entry) => entry.regular_hours + entry.overtime_hours > 0,
        );
        if (!lastSite || !hasCurrentHours) continue;
        if (!employeePlans.length) {
          throw new Error(`Create a ${lastSite} payroll batch before applying this site transfer.`);
        }
        const target = employeePlans.find(
          (plan) =>
            plan.batch.site.trim().toLowerCase() === lastSite.trim().toLowerCase() ||
            plan.batch.site.trim().toLowerCase() === "multiple sites" ||
            plan.batch.site.trim().toLowerCase() === "all sites",
        );
        if (!target) {
          throw new Error(`Create a ${lastSite} payroll batch before applying this site transfer.`);
        }
        const line = target.lines.find((item) => Number(item.employee_id) === employeeId);
        if (!line) continue;
        const fixedRecovery = monthBatches
          .filter((batch) => !plannedBatchIds.has(batch.id))
          .flatMap((batch) => batch.lines)
          .filter((item) => Number(item.employee_id) === employeeId)
          .reduce((sum, item) => sum + toNum(item.prev_advance) - toNum(item.new_advance), 0);
        const remaining = Math.max(0, carryForward(employeeId) - fixedRecovery);
        const room = Math.max(
          0,
          toNum(line.gross_pay) - toNum(line.food_deduction) - toNum(line.other_deduction),
        );
        line.prev_advance = Math.min(remaining, room);
        const calculation = calculatePayroll({
          regularHours: toNum(line.regular_hours),
          overtimeHours: toNum(line.overtime_hours),
          rate: toNum(line.rate),
          rateSegments: line.rate_segments ?? undefined,
          allowances: toNum(line.allowances),
          deductions: toNum(line.food_deduction) + toNum(line.other_deduction),
          advanceRecovery: toNum(line.prev_advance),
          policy: {
            ...payrollPolicy,
            overtimeMultiplier: line.overtime_multiplier ?? payrollPolicy.overtimeMultiplier,
          },
        });
        Object.assign(line, {
          net_salary: calculation.netPay,
          advance_recovery: calculation.advanceRecovery,
          net_pay: calculation.netPay,
        });
        employeePlans.forEach((plan) => {
          const other = plan.lines.find((item) => Number(item.employee_id) === employeeId);
          if (other && other !== line) {
            other.prev_advance = 0;
            const refreshed = calculatePayroll({
              regularHours: toNum(other.regular_hours),
              overtimeHours: toNum(other.overtime_hours),
              rate: toNum(other.rate),
              rateSegments: other.rate_segments ?? undefined,
              allowances: toNum(other.allowances),
              deductions: toNum(other.food_deduction) + toNum(other.other_deduction),
              advanceRecovery: 0,
              policy: {
                ...payrollPolicy,
                overtimeMultiplier: other.overtime_multiplier ?? payrollPolicy.overtimeMultiplier,
              },
            });
            Object.assign(other, {
              net_salary: refreshed.netPay,
              advance_recovery: 0,
              net_pay: refreshed.netPay,
            });
          }
        });
      }

      plans.sort((a, b) => {
        const removesEmployee = (plan: (typeof plans)[number]) =>
          [...affectedEmployeeIds].some(
            (employeeId) =>
              plan.batch.lines.some((line) => Number(line.employee_id) === employeeId) &&
              !plan.lines.some((line) => Number(line.employee_id) === employeeId),
          );
        return Number(removesEmployee(b)) - Number(removesEmployee(a));
      });
      for (const plan of plans) {
        await onSave({ ...plan.batch, lines: plan.lines, attendance_snapshot: plan.snapshot });
      }
      setRefreshReview(null);
      notify(
        `Applied ${selectedDiffs.length} attendance change(s) across ${plans.length} payroll batch(es).`,
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not refresh payroll.", "warn");
    }
  };

  function isProtectedDraftLine(line: PayrollLine): boolean {
    if (!draft?.id || !line.id) return false;
    const original = batches.find((batch) => batch.id === draft.id)?.lines.find((item) => item.id === line.id);
    return !!original && hasLinePayment(original);
  }

  const startEdit = (batch: PayrollBatch) => {
    setImportErrors([]);
    setSubmitError("");
    if (isPayrollBatchFinalized(batch) || (batch.lines.length > 0 && !canEditPayrollEmployees(batch))) {
      notify(
        "This batch is finalized or all employees have payments. Paid employees are protected.",
        "warn",
      );
      return;
    }
    if (!canDelete && !["DRAFT", "REVIEW"].includes(batch.status)) {
      notify(`Payroll batch in ${batch.status} status cannot be edited.`, "warn");
      return;
    }
    setDraft({
      ...batch,
      project_id:
        batch.project_id ?? (batch.lines.some(hasLinePayment) ? null : projects.find((project) => project.name === batch.site)?.id ?? null),
    });
  };

  const closeEditor = () => {
    if (saving || isImporting) return;
    setDraft(null);
    setImportErrors([]);
    setSubmitError("");
  };

  const validationErrors = useMemo(
    () =>
      draft ? validateBatch({ ...draft, lines: draft.lines.filter((line) => !isProtectedDraftLine(line)) }, month, employees, availableAdvance, locked, payrollPolicy) : [],
    [draft, month, employees, availableAdvance, locked, payrollPolicy, batches],
  );

  const importFile = async (file: File) => {
    setIsImporting(true);
    setImportErrors([]);
    setSubmitError("");
    try {
      const rows = await readPayrollImport(file);
      if (!rows.length) throw new Error("The file does not contain any payroll rows.");

      const issues: string[] = [];
      const imported: PayrollLine[] = [];
      const employeeIds = new Set(
        (draft?.lines ?? [])
          .filter((line) => line.employee_id !== "")
          .map((line) => String(line.employee_id)),
      );

      rows.forEach(({ rowNumber, values }) => {
        const databaseId =
          values["databaseid"] || values["internalid"] || values["employeeinternalid"];
        const empId =
          values["employeeid"] ||
          values["empid"] ||
          values["employeenumber"] ||
          values["employeeno"] ||
          values["idnumber"];
        const name = values["employee"] || values["name"] || values["employeename"];
        const selectors = [
          databaseId ? employees.filter((employee) => String(employee.id) === databaseId) : null,
          empId
            ? employees.filter(
                (employee) => employee.id_number.trim().toLowerCase() === empId.toLowerCase(),
              )
            : null,
          name
            ? employees.filter(
                (employee) => employee.name.trim().toLowerCase() === name.toLowerCase(),
              )
            : null,
        ].filter((matches): matches is Employee[] => matches !== null);
        let matchedEmployees = selectors[0] ?? [];
        for (const matches of selectors.slice(1)) {
          const matchingIds = new Set(matches.map((employee) => employee.id));
          matchedEmployees = matchedEmployees.filter((employee) => matchingIds.has(employee.id));
        }
        if (!selectors.length || matchedEmployees.length !== 1) {
          issues.push(
            `Row ${rowNumber}: ${
              matchedEmployees.length > 1
                ? "employee ID and name point to different or duplicate employees."
                : "employee was not found. Use Employee ID, Emp ID, or an exact employee name."
            }`,
          );
          return;
        }

        const employee = matchedEmployees[0]!;
        if (locked.has(String(employee.id))) {
          issues.push(`Row ${rowNumber}: ${employee.name} is already in another batch this month.`);
          return;
        }
        if (employeeIds.has(String(employee.id))) {
          issues.push(`Row ${rowNumber}: ${employee.name} appears more than once in this batch.`);
          return;
        }

        const issuesBeforeNumbers = issues.length;
        const readNumber = (label: string, keys: string[], required = false) => {
          const raw = keys.map((key) => values[key]).find((value) => value !== undefined) ?? "";
          if (!raw.trim()) {
            if (required) issues.push(`Row ${rowNumber}: ${label} is required.`);
            return 0;
          }
          const parsed = Number(raw);
          if (!Number.isFinite(parsed) || parsed < 0) {
            issues.push(`Row ${rowNumber}: ${label} must be a valid non-negative number.`);
            return 0;
          }
          return parsed;
        };

        const hours = readNumber("Hours", ["hours"], true);
        const rate = readNumber("Rate", ["rate"]);
        const food = readNumber("Food deduction", ["fooddeduction", "food", "fooddeduct"]);
        const previousAdvance = readNumber("Adv deduction", [
          "advdeduction",
          "advancededuction",
          "previousadvance",
          "prevadvance",
          "prevadv",
        ]);
        const newAdvance = readNumber("New advance", ["newadvance", "newadv"]);
        const otherDeduction = readNumber("Other deduction", ["otherdeduction", "otherdeduct"]);
        const paid = readNumber("Paid", ["paid"]);
        if (issues.length > issuesBeforeNumbers) return;

        const line: PayrollLine = {
          employee_id: employee.id,
          foreman: values["foreman"] || draft?.foreman || "",
          hours,
          rate: values["rate"]?.trim()
            ? rate
            : (effectiveRateForMonth(employee.id, month, salaryHistory) ?? employee.hourly_rate),
          food_deduction: food,
          prev_advance:
            values["advdeduction"] ||
            values["advancededuction"] ||
            values["previousadvance"] ||
            values["prevadvance"] ||
            values["prevadv"]
              ? previousAdvance
              : 0,
          new_advance: newAdvance,
          other_deduction: otherDeduction,
          net_salary: 0,
          paid,
        };
        line.net_salary = computeNet(line);
        imported.push(line);
        employeeIds.add(String(employee.id));
      });

      if (issues.length) {
        setImportErrors(issues);
        return;
      }
      if (!imported.length) {
        setImportErrors(["The file did not contain any usable employee rows."]);
        return;
      }

      setDraft((current) =>
        current
          ? {
              ...current,
              lines: [
                ...current.lines.filter((line) => line.employee_id !== "" || lineHasValues(line)),
                ...imported,
              ],
            }
          : current,
      );
      notify(`${imported.length} employee row(s) imported.`);
    } catch (error) {
      setImportErrors([
        error instanceof Error
          ? error.message
          : "Could not read this file. Check it and try again.",
      ]);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
      setIsImporting(false);
    }
  };

  const setLine = (idx: number, patch: Partial<PayrollLine>) => {
    setDraft((d) => {
      if (!d) return d;
      const lines = d.lines.map((l, i) => {
        if (i !== idx || isProtectedDraftLine(l)) return l;
        const next = { ...l, ...patch };
        if (
          patch.hours !== undefined ||
          patch.overtime_hours !== undefined ||
          patch.rate !== undefined
        ) {
          next.rate_segments = null;
        }
        if (next.calculation_version) {
          const overtimeHours = toNum(next.overtime_hours);
          const regularHours =
            patch.hours !== undefined
              ? Math.max(0, toNum(next.hours) - overtimeHours)
              : toNum(next.regular_hours);
          const calculation = calculatePayroll({
            regularHours,
            overtimeHours,
            rate: toNum(next.rate),
            rateSegments: next.rate_segments ?? undefined,
            allowances: toNum(next.allowances),
            deductions: toNum(next.food_deduction) + toNum(next.other_deduction),
            advanceRecovery: toNum(next.prev_advance),
            policy: {
              ...payrollPolicy,
              overtimeMultiplier: next.overtime_multiplier ?? payrollPolicy.overtimeMultiplier,
            },
          });
          Object.assign(next, {
            hours: calculation.regularHours + calculation.overtimeHours,
            regular_hours: calculation.regularHours,
            overtime_hours: calculation.overtimeHours,
            regular_pay: calculation.regularPay,
            overtime_pay: calculation.overtimePay,
            allowances: calculation.allowances,
            gross_pay: calculation.grossPay,
            deductions: calculation.deductions,
            advance_recovery: calculation.advanceRecovery,
            net_pay: calculation.netPay,
            net_salary: calculation.netPay,
          });
        } else {
          next.net_salary = computeNet(next);
        }
        return next;
      });
      return { ...d, lines };
    });
  };

  const pickEmployee = (idx: number, value: string) => {
    if (value && locked.has(value)) {
      notify("This employee is already in another payroll batch for this month.", "warn");
      return;
    }
    if (value && draft?.lines.some((l, i) => i !== idx && String(l.employee_id) === value)) {
      notify("This employee is already on this batch.", "warn");
      return;
    }
    const emp = employees.find((e) => String(e.id) === value);
    setLine(idx, {
      employee_id: value ? Number(value) : "",
      foreman_user_id: null,
      foreman: "",
      rate: emp ? (effectiveRateForMonth(emp.id, month, salaryHistory) ?? emp.hourly_rate) : "",
      food_deduction:
        emp && draft
          ? Math.max(
              0,
              Math.min(
                calendarSiteFood(
                  month,
                  draft.site,
                  timesheets.filter((entry) => entry.employee_id === emp.id),
                  foodDeployments.filter((entry) => entry.employee_id === emp.id),
                  toNum(emp.default_food_deduction ?? defaultFoodDeduction),
                ),
                foodDeductionForEmployee(emp.id) -
                  monthBatches
                    .filter((batch) => batch.id !== draft.id)
                    .flatMap((batch) => batch.lines)
                    .filter((line) => Number(line.employee_id) === emp.id)
                    .reduce((sum, line) => sum + toNum(line.food_deduction), 0),
              ),
            )
          : "",
      prev_advance: "",
    });
  };

  const foremanForLine = (line: PayrollLine) =>
    line.foreman_user_id ??
    foremen.find(
      (foreman) =>
        (foreman.full_name || foreman.email || "").trim().toLowerCase() ===
        line.foreman.trim().toLowerCase(),
    )?.user_id ??
    (line.foreman ? "legacy" : "");

  const chooseLineForeman = (index: number, userId: string) => {
    if (userId === "legacy") return;
    const foreman = foremen.find((item) => item.user_id === userId);
    setLine(index, {
      foreman_user_id: foreman?.user_id ?? null,
      foreman: foreman?.full_name ?? foreman?.email ?? "",
    });
  };

  const totals = draft
    ? draft.lines.reduce(
        (acc, l) => ({
          gross: acc.gross + lineGross(l),
          net: acc.net + toNum(l.net_salary),
          paid: acc.paid + toNum(l.paid),
          balance: acc.balance + toNum(l.net_salary) - toNum(l.paid),
        }),
        { gross: 0, net: 0, paid: 0, balance: 0 },
      )
    : null;

  const refreshSites = refreshReview
    ? [
        ...new Set(
          [
            ...refreshReview.current.map((entry) => entry.site),
            ...(refreshReview.batch.attendance_snapshot ?? []).map((entry) => entry.site),
          ].filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b))
    : [];
  const visibleRefreshDiffs =
    refreshReview?.diffs.filter((diff) => {
      const employee = employees.find((item) => item.id === diff.employeeId);
      const employeeText = `${employee?.name ?? ""} ${diff.employeeId}`.toLowerCase();
      if (refreshEmployeeFilter && !employeeText.includes(refreshEmployeeFilter.toLowerCase()))
        return false;
      if (!refreshSiteFilter) return true;
      const sites = [
        ...refreshReview.batch
          .attendance_snapshot!.filter(
            (entry) =>
              entry.employee_id === diff.employeeId &&
              (!diff.workDate || entry.work_date === diff.workDate),
          )
          .map((entry) => entry.site),
        ...refreshReview.current
          .filter(
            (entry) =>
              entry.employee_id === diff.employeeId &&
              (!diff.workDate || entry.work_date === diff.workDate),
          )
          .map((entry) => entry.site),
      ];
      return sites.some((siteName) => siteName === refreshSiteFilter);
    }) ?? [];

  const save = async () => {
    if (!draft) return;
    if (isImporting || validationErrors.length || importErrors.length) return;
    setSubmitError("");
    try {
      await onSave({ ...draft, month });
      setDraft(null);
      setImportErrors([]);
    } catch (error) {
      setSubmitError(errorMessage(error, "Could not save payroll batch."));
    }
  };

  const changeStatus = async (batch: PayrollBatch, status: PayrollBatchStatus) => {
    try {
      assertPayrollStatusTransition(batch, status);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not change payroll status.", "warn");
      return;
    }
    const unpaidLines = batch.lines.filter((line) => !hasLinePayment(line));
    if (status === "APPROVED" || status === "PAID") {
      try {
        assertPayrollDeductionLimits(
          unpaidLines.map((line) => ({
            ...(line.id ? { id: line.id } : {}),
            batch_id: batch.id,
            employee_id: Number(line.employee_id),
            food_deduction: toNum(line.food_deduction),
            prev_advance: toNum(line.prev_advance),
            new_advance: toNum(line.new_advance),
            gross_pay: lineGross(line),
            other_deduction: toNum(line.other_deduction),
          })),
          batches,
          advances,
          timesheets,
          new Map(
            employees.map((employee) => [
              employee.id,
              toNum(employee.default_food_deduction ?? defaultFoodDeduction),
            ]),
          ),
          foodDeployments,
        );
      } catch (error) {
        notify(
          error instanceof Error ? error.message : "Could not reconcile payroll deductions.",
          "warn",
        );
        return;
      }
    }
    if (status === "APPROVED") {
      const otherBatchEmployees = lockedEmployeeIds(batches, batch.month, batch.id, batch.site);
      const issues = unpaidLines.length ? validateBatch(
        { ...batch, lines: unpaidLines },
        batch.month,
        employees,
        (employeeId) => availableAdvance(employeeId, batch.id),
        otherBatchEmployees,
        payrollPolicy,
      ) : [];
      if (issues.length) {
        notify(`Payroll reconciliation failed: ${issues.slice(0, 3).join(" ")}`, "warn");
        return;
      }
      const snapshotIssues = batch.lines.flatMap((line, index) => {
        if (hasLinePayment(line)) return [];
        if (!line.calculation_version) return [];
        const calculation = calculatePayroll({
          regularHours:
            line.regular_hours === null || line.regular_hours === undefined
              ? Math.max(0, toNum(line.hours) - toNum(line.overtime_hours))
              : toNum(line.regular_hours),
          overtimeHours: toNum(line.overtime_hours),
          rate: toNum(line.rate),
          allowances: toNum(line.allowances),
          deductions: toNum(line.food_deduction) + toNum(line.other_deduction),
          advanceRecovery: toNum(line.prev_advance),
          rateSegments: line.rate_segments ?? undefined,
          policy: {
            ...payrollPolicy,
            overtimeMultiplier: line.overtime_multiplier ?? payrollPolicy.overtimeMultiplier,
          },
        });
        const comparisons: Array<[string, unknown, number]> = [
          ["gross", line.gross_pay, calculation.grossPay],
          ["deductions", line.deductions, calculation.deductions],
          ["advance recovery", line.advance_recovery, calculation.advanceRecovery],
          ["net", line.net_pay ?? line.net_salary, calculation.netPay],
        ];
        return comparisons
          .filter(
            ([_, actual, expected]) => actual == null || Math.abs(toNum(actual) - expected) > 0.001,
          )
          .map(([label]) => `Line ${index + 1}: ${label} does not match its calculation snapshot.`);
      });
      if (snapshotIssues.length) {
        notify(`Payroll reconciliation failed: ${snapshotIssues[0]}`, "warn");
        return;
      }
    }
    try {
      await onStatus(batch.id, status);
      notify(`Payroll batch status changed to ${status}.`);
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "Could not change payroll batch status.",
        "warn",
      );
    }
  };

  const sharePayroll = async (batch: PayrollBatch) => {
    setSharing(true);
    try {
      const blob = payrollBatchBlob(batch, employees);
      const file = new File([blob], payrollBatchFilename(batch), { type: "application/pdf" });
      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
        share?: (data: ShareData) => Promise<void>;
      };
      if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          title: `${batch.site || "Payroll"} — ${monthLabel(batch.month)}`,
          text: `Payroll report for ${batch.site || "site"}, ${monthLabel(batch.month)}.`,
          files: [file],
        });
        return;
      }
      downloadPayrollBatch(batch, employees);
      const message = encodeURIComponent(
        `Payroll report for ${batch.site || "site"}, ${monthLabel(batch.month)}. Please attach the downloaded PDF.`,
      );
      window.open(`https://wa.me/?text=${message}`, "_blank", "noopener,noreferrer");
      notify("The PDF was downloaded. Attach it in the WhatsApp window that opened.", "warn");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      notify(error instanceof Error ? error.message : "Could not share the payroll PDF.", "warn");
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className={card + " mobile-toolbar flex flex-col gap-3 p-4 sm:flex-row sm:items-center"}>
        <div className="flex-1">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Payroll month
          </label>
          <select
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setGenerationSite("");
              setPreview(null);
            }}
            className={select + " sm:w-64"}
          >
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-48 flex-1">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Payroll site
          </label>
          <select
            value={generationSite}
            onChange={(event) => {
              setGenerationSite(event.target.value);
              setPreview(null);
            }}
            className={select}
            aria-label="Site for payroll generation"
          >
            <option value="">All sites</option>
            {monthTimesheetSites.map((siteName) => (
              <option key={siteName} value={siteName}>
                {siteName}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-44 flex-1">
          <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Assignment snapshot date
          </label>
          <input
            type="date"
            value={snapshotDate}
            onChange={(event) => {
              setSnapshotDate(event.target.value);
              setPreview(null);
            }}
            className={input}
            aria-label="Assignment snapshot date"
          />
        </div>
        <div className="text-xs text-muted-foreground">
          <span className="font-semibold">Food: 1 OMR / calendar day</span>
          <span className="ml-2">{monthlyCalendarFood(month, 1)} OMR / month</span>
        </div>
        <button
          onClick={() => generateFromTimesheets(true)}
          disabled={
            timesheetsLoading ||
            Boolean(timesheetsError) ||
            foodDeploymentsQuery.isPending ||
            foodDeploymentsQuery.isError
          }
          className={btnOutline}
        >
          <Clock3 size={15} /> Preview Payroll
        </button>
        {preview && (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-3"
            onClick={() => setPreview(null)}
          >
            <div
              className={card + " flex max-h-[90vh] w-full max-w-3xl flex-col p-4"}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-extrabold text-navy">Payroll preview</h3>
                  <p className="text-xs text-muted-foreground">
                    {monthLabel(preview.month)} · {preview.site} · {preview.lines.length}{" "}
                    employee(s) · regular rate only
                  </p>
                </div>
                <button
                  onClick={() => setPreview(null)}
                  className={btnOutline}
                  aria-label="Close preview"
                >
                  <X size={15} />
                </button>
              </div>
              {coverageIssues > 0 ? (
                <div
                  role="alert"
                  className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-warn/40 bg-warn/10 p-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-bold">
                      {coverage.missing} worker(s) with attendance would still be missing
                    </span>
                    {coverage.hoursDiffer > 0 && ` · ${coverage.hoursDiffer} with different hours`}
                    <div className="truncate text-muted-foreground">
                      {coverage.rows
                        .filter((row) => row.status === "missing")
                        .slice(0, 6)
                        .map(
                          (row) =>
                            employees.find((item) => item.id === row.employeeId)?.name ??
                            `Employee ${row.employeeId}`,
                        )
                        .join(", ")}
                    </div>
                  </div>
                  <button onClick={() => setCoverageOpen(true)} className={btnOutline}>
                    Review
                  </button>
                </div>
              ) : (
                <p className="mb-3 rounded-lg border border-money/30 bg-money/10 p-2 text-xs font-semibold text-money">
                  Every worker with attendance is covered by a saved batch or this preview.
                </p>
              )}
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[860px] text-xs">
                  <thead className="sticky top-0 bg-navy-soft">
                    <tr className="text-left text-[10px] font-bold uppercase text-muted-foreground">
                      <th className="px-2 py-2">Employee</th>
                      <th className="px-2 py-2 text-right">Hours</th>
                      <th className="px-2 py-2 text-right">Rate</th>
                      <th className="px-2 py-2 text-right">Base</th>
                      <th className="px-2 py-2 text-right">OT</th>
                      <th className="px-2 py-2 text-right">Food deduction</th>
                      <th className="px-2 py-2 text-right">Allowances</th>
                      <th className="px-2 py-2 text-right">Net pay</th>
                      <th className="px-2 py-2 text-right">Days worked</th>
                      <th className="px-2 py-2 text-left">Site</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.lines.map((l) => {
                      const emp = employees.find((e) => e.id === l.employee_id);
                      return (
                        <tr key={l.employee_id} className="border-b border-border">
                          <td className="px-2 py-1.5 font-semibold text-navy">
                            {emp?.name ?? `#${l.employee_id}`}
                            <span className="ml-1 font-mono text-[10px] text-muted-foreground">
                              {emp?.id_number?.trim() || "Not Assigned"}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-right">{fmt(toNum(l.hours))}</td>
                          <td className="px-2 py-1.5 text-right">{fmt(toNum(l.rate))}</td>
                          <td className="px-2 py-1.5 text-right">{fmt(toNum(l.regular_pay))}</td>
                          <td className="px-2 py-1.5 text-right">{fmt(toNum(l.overtime_pay))}</td>
                          <td className="px-2 py-1.5 text-right">{fmt(toNum(l.food_deduction))}</td>
                          <td className="px-2 py-1.5 text-right">{fmt(toNum(l.allowances))}</td>
                          <td className="px-2 py-1.5 text-right font-bold text-navy">
                            {fmt(toNum(l.net_pay ?? l.net_salary))}
                          </td>
                          <td className="px-2 py-1.5 text-right">{l.days_worked ?? 0}</td>
                          <td className="px-2 py-1.5">
                            <div className="font-semibold">{l.site ?? preview.site}</div>
                            {(l.actual_site_breakdown ?? []).map((allocation) => (
                              <div key={`${allocation.projectId ?? allocation.site}:${allocation.foreman}`} className="text-[10px] text-muted-foreground">
                                {allocation.site}: {fmt(allocation.regularHours + allocation.overtimeHours)} h
                              </div>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-navy-soft/60 font-bold text-navy">
                      <td className="px-2 py-2">Total</td>
                      <td className="px-2 py-2 text-right">
                        {fmt(preview.lines.reduce((t, l) => t + toNum(l.hours), 0))}
                      </td>
                      <td />
                      <td className="px-2 py-2 text-right">
                        {fmt(
                          preview.lines.reduce(
                            (t, l) => t + toNum(l.gross_pay ?? l.regular_pay ?? 0),
                            0,
                          ),
                        )}
                        {fmt(preview.lines.reduce((t, l) => t + toNum(l.regular_pay), 0))}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {fmt(preview.lines.reduce((t, l) => t + toNum(l.overtime_pay), 0))}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {fmt(preview.lines.reduce((t, l) => t + toNum(l.food_deduction), 0))}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {fmt(preview.lines.reduce((t, l) => t + toNum(l.allowances), 0))}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {fmt(
                          preview.lines.reduce((t, l) => t + toNum(l.net_pay ?? l.net_salary), 0),
                        )}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {preview.lines.reduce((t, l) => t + (l.days_worked ?? 0), 0)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button onClick={() => setPreview(null)} className={btnOutline}>
                  Cancel
                </button>
                <button
                  onClick={() => generateFromTimesheets(false)}
                  disabled={saving}
                  className={btnGold}
                >
                  {saving ? (
                    <LoaderCircle size={15} className="animate-spin" />
                  ) : (
                    <Clock3 size={15} />
                  )}
                  {saving ? "Generating…" : "Generate payroll"}
                </button>
              </div>
            </div>
          </div>
        )}
        <button
          onClick={() => generateFromTimesheets()}
          disabled={
            timesheetsLoading ||
            Boolean(timesheetsError) ||
            foodDeploymentsQuery.isPending ||
            foodDeploymentsQuery.isError
          }
          className={btnOutline}
        >
          <Clock3 size={15} />{" "}
          {timesheetsLoading ? "Loading timesheets…" : "Generate Batch from Timesheets"}
        </button>
        <button
          type="button"
          onClick={() => setCoverageOpen(true)}
          disabled={timesheetsLoading || Boolean(timesheetsError) || batchesQuery.isLoading}
          className={btnOutline}
        >
          <ListChecks size={15} /> Check missing workers
          {!preview && coverageIssues > 0 && (
            <span className="rounded-full bg-danger px-1.5 text-[10px] font-bold text-primary-foreground">
              {coverageIssues}
            </span>
          )}
        </button>
        {coverageOpen && (
          <PayrollCoverageDialog
            month={month}
            site={generationSite}
            result={coverage}
            employees={employees}
            includesPreview={Boolean(preview)}
            onClose={() => setCoverageOpen(false)}
          />
        )}
        {canDelete && (
          <button
            type="button"
            onClick={() => void refreshAllBatches()}
            disabled={refreshing || timesheetsLoading}
            className={btnOutline}
          >
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} /> Refresh all batches
          </button>
        )}
      </div>
      {(timesheetsError || projectsError) && (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger"
        >
          {[
            timesheetsError && `Could not load attendance for payroll: ${timesheetsError}`,
            projectsError && `Could not load sites: ${projectsError}`,
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      )}
      <section
        className="mobile-metric-grid grid grid-cols-2 gap-3 sm:grid-cols-4"
        aria-label={`${monthLabel(month)} payroll summary`}
      >
        {[
          { label: "Payroll batches", value: String(monthBatches.length) },
          { label: "Employees included", value: String(monthSummary.employees) },
          { label: "Net payroll", value: `${fmt(monthSummary.net)} OMR` },
          { label: "Balance due", value: `${fmt(monthSummary.net - monthSummary.paid)} OMR` },
        ].map((item, index) => (
          <div
            key={item.label}
            className={`${card} mobile-metric p-3.5${index === 2 ? " mobile-metric-primary" : index === 3 && monthSummary.net > monthSummary.paid ? " mobile-metric-alert" : ""}`}
          >
            <p>{item.label}</p>
            <strong>{item.value}</strong>
          </div>
        ))}
      </section>

      {locked.size > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-xs font-medium text-slate-700">
          <CheckCircle2 size={14} className="text-gold-dark" />
          {locked.size} employee(s) already included in another batch for this site or an all-sites
          batch in {monthLabel(month)} — blocked here to prevent duplicate payroll entries.
        </p>
      )}

      <Dialog
        open={Boolean(draft)}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
      >
        {draft && (
          <DialogContent className="flex h-[94vh] max-h-[94vh] w-[98vw] max-w-[98vw] flex-col gap-0 overflow-hidden p-0 sm:rounded-xl">
            <DialogHeader className="border-b border-border px-5 py-4 pr-12 text-left">
              <DialogTitle className="font-display text-xl font-extrabold text-navy">
                {draft.id ? "Edit payroll batch" : "Create payroll batch"}
              </DialogTitle>
              <DialogDescription>
                Review employee amounts and resolve any flagged issues before saving.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap items-end gap-3 border-b border-border bg-navy-soft px-4 py-3">
              <div className="min-w-40 flex-1">
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Project
                </label>
                <select
                  value={draft.project_id ?? (draft.site ? "legacy-site" : "")}
                  disabled={draft.lines.some(isProtectedDraftLine)}
                  onChange={(event) => {
                    if (event.target.value === "legacy-site") {
                      setDraft({ ...draft, project_id: null });
                      return;
                    }
                    updateProject(event.target.value);
                  }}
                  className={select}
                  aria-label="Payroll project"
                >
                  <option value="">Select project…</option>
                  {draft.site && !draft.project_id && (
                    <option value="legacy-site">{draft.site} (no single project)</option>
                  )}
                  {draft.project_id &&
                    !projects.some((project) => project.id === draft.project_id) && (
                      <option value={draft.project_id}>{draft.site} (unavailable)</option>
                    )}
                  {projects
                    .filter((project) => project.active || project.id === draft.project_id)
                    .map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                        {project.active ? "" : " (inactive)"}
                      </option>
                    ))}
                </select>
              </div>
              <div className="min-w-40 flex-1">
                <label className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Batch foreman
                </label>
                <select
                  value={draft.foreman_user_id ?? (draft.foreman ? "legacy" : "")}
                  disabled={draft.lines.some(isProtectedDraftLine)}
                  onChange={(event) => {
                    if (event.target.value === "legacy") {
                      setDraft({ ...draft, foreman_user_id: null });
                      return;
                    }
                    const foreman = foremen.find((item) => item.user_id === event.target.value);
                    setDraft({
                      ...draft,
                      foreman_user_id: foreman?.user_id ?? null,
                      foreman: foreman?.full_name ?? foreman?.email ?? "",
                    });
                  }}
                  className={select}
                  aria-label="Batch foreman"
                >
                  <option value="">Unassigned</option>
                  {draft.foreman && !draft.foreman_user_id && (
                    <option value="legacy">{draft.foreman} (existing)</option>
                  )}
                  {foremen.map((foreman) => (
                    <option key={foreman.user_id} value={foreman.user_id}>
                      {foreman.full_name || foreman.email || "Unnamed foreman"}
                    </option>
                  ))}
                  {draft.foreman_user_id &&
                    !foremen.some((item) => item.user_id === draft.foreman_user_id) && (
                      <option value={draft.foreman_user_id}>{draft.foreman} (inactive)</option>
                    )}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv"
                className="sr-only"
                aria-label="Choose an Excel workbook or CSV file"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void importFile(file);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting || saving}
                className={btnOutline}
              >
                <Upload size={15} /> {isImporting ? "Checking file…" : "Import Excel / CSV"}
              </button>
              <button type="button" onClick={downloadPayrollImportTemplate} className={btnOutline}>
                <Download size={15} /> Download template
              </button>
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <FileSpreadsheet size={14} />
                Imports append checked rows from the first worksheet. Excel IDs must match employee
                records.
              </p>
            </div>

            {(validationErrors.length > 0 || importErrors.length > 0 || submitError) && (
              <div className="mx-4 mt-3 max-h-32 overflow-y-auto rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
                <p className="mb-1 flex items-center gap-2 font-bold">
                  <AlertTriangle size={16} />
                  {importErrors.length
                    ? `${importErrors.length} spreadsheet issue(s) need attention`
                    : submitError
                      ? "The batch could not be saved"
                      : `${validationErrors.length} issue(s) to fix before saving`}
                </p>
                <ul className="list-inside list-disc space-y-0.5 text-xs">
                  {submitError && <li>{submitError}</li>}
                  {importErrors.map((error, index) => (
                    <li key={`import-${index}`}>{error}</li>
                  ))}
                  {validationErrors.map((error, index) => (
                    <li key={`validation-${index}`}>{error}</li>
                  ))}
                </ul>
                {importErrors.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setImportErrors([])}
                    className="mt-2 text-xs font-bold underline underline-offset-2"
                  >
                    Dismiss import issues
                  </button>
                )}
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-auto px-2 py-3 sm:px-4">
              <div className="hidden overflow-x-auto md:block xl:overflow-x-visible">
                <table className="w-full min-w-270 text-xs">
                  <thead className="bg-card shadow-[0_1px_0_0_hsl(var(--border))]">
                    <tr className="border-b border-border text-left text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2">Employee</th>
                      <th className="px-2 py-2">Emp ID</th>
                      <th className="px-2 py-2">Foreman</th>
                      <th className="px-2 py-2 text-right">Hours</th>
                      <th className="px-2 py-2 text-right">Rate</th>
                      <th className="px-2 py-2 text-right">Gross</th>
                      <th className="px-2 py-2 text-right">Food</th>
                      <th className="px-2 py-2 text-right">Adv deduction</th>
                      <th className="px-2 py-2 text-right">New adv.</th>
                      <th className="px-2 py-2 text-right">Other ded.</th>
                      <th className="px-2 py-2 text-right">Net</th>
                      <th className="px-2 py-2 text-right">Paid</th>
                      <th className="px-2 py-2 text-right">Balance</th>
                      <th className="px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {draft.lines.map((l, idx) => {
                      const carry = l.employee_id ? availableAdvance(l.employee_id) : 0;
                      return (
                        <tr key={idx} className="border-b border-border align-top last:border-0">
                          <td className="px-3 py-2">
                            {isProtectedDraftLine(l) ? (
                              <div className="text-xs font-semibold text-foreground">
                                {employees.find((employee) => employee.id === l.employee_id)?.name ?? l.employee_id}
                                <p className="mt-1 text-[10px] text-muted-foreground">Payment recorded · protected</p>
                              </div>
                            ) : <EmployeeSearchSelect
                              employees={employees}
                              locked={locked}
                              value={l.employee_id}
                              onPick={(v) => pickEmployee(idx, v)}
                            />}
                            {l.employee_id !== "" && (carry > 0 || toNum(l.new_advance) > 0) && (
                              <div className="mt-1 space-y-0.5 text-[10px] font-semibold">
                                <p className="text-warn">
                                  Current outstanding advance: {fmt(carry)}
                                </p>
                                <p className="text-slate-600">
                                  Adv deduction now: {fmt(Math.min(toNum(l.prev_advance), carry))} ·
                                  Carries to next month:{" "}
                                  {fmt(
                                    Math.max(
                                      0,
                                      carry - toNum(l.prev_advance) + toNum(l.new_advance),
                                    ),
                                  )}
                                </p>
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2 py-2 font-mono text-[11px] text-slate-600">
                            {empIdLabel(employees, l.employee_id)}
                          </td>
                          <td className="px-2 py-2">
                            {foremanLine === idx ? (
                              <select
                                autoFocus
                                value={foremanForLine(l)}
                                onChange={(e) => chooseLineForeman(idx, e.target.value)}
                                onBlur={() => setForemanLine(null)}
                                className={inputSm + " min-w-30"}
                                aria-label={`Foreman for ${employees.find((employee) => employee.id === l.employee_id)?.name ?? `line ${idx + 1}`}`}
                              >
                                <option value="">
                                  Batch default ({draft.foreman || "Unassigned"})
                                </option>
                                {l.foreman && !l.foreman_user_id && (
                                  <option value="legacy">{l.foreman} (existing)</option>
                                )}
                                {foremen.map((foreman) => (
                                  <option key={foreman.user_id} value={foreman.user_id}>
                                    {foreman.full_name || foreman.email || "Unnamed foreman"}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setForemanLine(idx)}
                                disabled={isProtectedDraftLine(l)}
                                title="Change foreman for this employee"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-gold hover:bg-gold/10"
                              >
                                <HardHat size={13} className="text-gold-dark" />
                                {l.foreman || draft.foreman || "Set"}
                              </button>
                            )}
                          </td>
                          {(["hours", "rate"] as const).map((f) => (
                            <td key={f} className="px-2 py-2">
                              <input
                                type="number"
                                step="0.01"
                                value={l[f] as string}
                                disabled={isProtectedDraftLine(l)}
                                onChange={(e) => setLine(idx, { [f]: e.target.value })}
                                className={`${inputSm} w-20 text-right`}
                              />
                            </td>
                          ))}
                          <td className="px-2 py-2 text-right font-semibold text-navy">
                            {fmt(lineGross(l))}
                          </td>
                          {(
                            [
                              "food_deduction",
                              "prev_advance",
                              "new_advance",
                              "other_deduction",
                            ] as const
                          ).map((f) => (
                            <td key={f} className="px-2 py-2">
                              <input
                                type="number"
                                step="0.01"
                                value={l[f] as string}
                                disabled={isProtectedDraftLine(l)}
                                onChange={(e) => setLine(idx, { [f]: e.target.value })}
                                className={`${inputSm} w-20 text-right ${f === "new_advance" && toNum(l.new_advance) > 0 ? "border-gold bg-gold/10 font-extrabold text-warn" : ""}`}
                              />
                              {f === "food_deduction" &&
                                (() => {
                                  const b = foodBreakdown(l);
                                  return b ? (
                                    <p
                                      className="mt-0.5 w-20 text-[10px] leading-tight text-muted-foreground"
                                      title={`Days ${b.ranges}`}
                                    >
                                      {b.count} days = {fmt(b.amount)}
                                    </p>
                                  ) : null;
                                })()}
                            </td>
                          ))}
                          <td className="px-2 py-2 text-right font-bold text-money">
                            {fmt(toNum(l.net_salary))}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              step="0.01"
                              value={l.paid as string}
                              disabled={isProtectedDraftLine(l)}
                              onChange={(e) => setLine(idx, { paid: e.target.value })}
                              className={inputSm + " w-20 text-right"}
                            />
                          </td>
                          <td className="px-2 py-2 text-right font-semibold">
                            {fmt(toNum(l.net_salary) - toNum(l.paid))}
                          </td>
                          <td className="px-2 py-2">
                            {!isProtectedDraftLine(l) && (canDelete || !l.id) && (
                              <button
                                type="button"
                                title="Remove line"
                                onClick={() =>
                                  setDraft({
                                    ...draft,
                                    lines: draft.lines.filter((_, i) => i !== idx),
                                  })
                                }
                                className={btnIcon + " hover:border-danger hover:text-danger"}
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {totals && (
                    <tfoot>
                      <tr className="bg-navy-soft/70 font-bold text-navy">
                        <td className="px-3 py-2" colSpan={5}>
                          Totals
                        </td>
                        <td className="px-2 py-2 text-right">{fmt(totals.gross)}</td>
                        <td className="px-2 py-2" colSpan={4} />
                        <td className="px-2 py-2 text-right text-money">{fmt(totals.net)}</td>
                        <td className="px-2 py-2 text-right">{fmt(totals.paid)}</td>
                        <td className="px-2 py-2 text-right">{fmt(totals.balance)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* Mobile: one card per employee */}
              <div className="space-y-3 p-3 md:hidden">
                {draft.lines.map((l, idx) => (
                  <fieldset
                    key={idx}
                    disabled={isProtectedDraftLine(l)}
                    className="mobile-payroll-card rounded-lg border border-border bg-card p-3 shadow-sm"
                  >
                    <div className="mb-2 flex items-start gap-2">
                      <div className="flex-1">
                        <EmployeeSearchSelect
                          employees={employees}
                          locked={locked}
                          value={l.employee_id}
                          onPick={(v) => pickEmployee(idx, v)}
                        />
                        <p className="mt-1 font-mono text-[10px] text-slate-500">
                          ID {empIdLabel(employees, l.employee_id)}
                        </p>
                        {isProtectedDraftLine(l) && <p className="mt-1 text-xs font-semibold text-muted-foreground">Payment recorded · protected</p>}
                      </div>
                      {!isProtectedDraftLine(l) && (canDelete || !l.id) && (
                        <button
                          type="button"
                          title="Remove line"
                          onClick={() =>
                            setDraft({ ...draft, lines: draft.lines.filter((_, i) => i !== idx) })
                          }
                          className={btnIcon + " hover:border-danger hover:text-danger"}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>

                    <label className="mb-2 block">
                      <span className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase text-slate-500">
                        <HardHat size={12} className="text-gold-dark" /> Foreman
                      </span>
                      <select
                        value={foremanForLine(l)}
                        onChange={(e) => chooseLineForeman(idx, e.target.value)}
                        className={inputSm}
                        aria-label={`Foreman for ${employees.find((employee) => employee.id === l.employee_id)?.name ?? `line ${idx + 1}`}`}
                      >
                        <option value="">Batch default ({draft.foreman || "Unassigned"})</option>
                        {l.foreman && !l.foreman_user_id && (
                          <option value="legacy">{l.foreman} (existing)</option>
                        )}
                        {foremen.map((foreman) => (
                          <option key={foreman.user_id} value={foreman.user_id}>
                            {foreman.full_name || foreman.email || "Unnamed foreman"}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="grid grid-cols-2 gap-3">
                      {(
                        [
                          ["hours", "Hours"],
                          ["rate", "Rate"],
                          ["food_deduction", "Food"],
                          ["prev_advance", "Adv deduction"],
                          ["new_advance", "New adv."],
                          ["other_deduction", "Other ded."],
                          ["paid", "Paid"],
                        ] as const
                      ).map(([f, label]) => (
                        <label key={f} className="block">
                          <span className="mb-1 block text-[10px] font-bold uppercase text-slate-500">
                            {label}
                          </span>
                          <input
                            type="number"
                            inputMode="decimal"
                            step="0.01"
                            value={l[f] as string}
                            onChange={(e) => setLine(idx, { [f]: e.target.value })}
                            className={`${inputSm} text-right ${f === "new_advance" && toNum(l.new_advance) > 0 ? "border-gold bg-gold/10 font-extrabold text-warn" : ""}`}
                          />
                          {f === "food_deduction" &&
                            (() => {
                              const b = foodBreakdown(l);
                              return b ? (
                                <span className="mt-0.5 block text-[10px] leading-tight text-muted-foreground">
                                  Days {b.ranges} · {b.count} × 1 = {fmt(b.amount)} OMR
                                </span>
                              ) : null;
                            })()}
                        </label>
                      ))}
                      <div className="self-end rounded-md bg-navy-soft px-3 py-2 text-right">
                        <span className="block text-[10px] font-bold uppercase text-slate-500">
                          Net
                        </span>
                        <span className="text-sm font-extrabold text-money">
                          {fmt(toNum(l.net_salary))}
                        </span>
                      </div>
                    </div>

                    <p className="mt-2 flex justify-between text-[11px] font-semibold text-slate-600">
                      <span>Gross {fmt(lineGross(l))}</span>
                      <span>Balance {fmt(toNum(l.net_salary) - toNum(l.paid))}</span>
                    </p>
                  </fieldset>
                ))}

                {totals && (
                  <div className="rounded-lg bg-navy-soft/70 px-3 py-2 text-xs font-bold text-navy">
                    Totals — Gross {fmt(totals.gross)} · Net {fmt(totals.net)} · Paid{" "}
                    {fmt(totals.paid)} · Balance {fmt(totals.balance)}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3">
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, lines: [...draft.lines, emptyLine()] })}
                  className={btnOutline}
                >
                  <Plus size={15} /> Add employee line
                </button>
                {onNewEmployee && (
                  <button type="button" onClick={onNewEmployee} className={btnOutline}>
                    <UserPlus size={15} /> New employee
                  </button>
                )}
              </div>
            </div>

            <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-card px-4 py-3">
              <button
                type="button"
                onClick={closeEditor}
                disabled={saving || isImporting}
                className={btnOutline}
              >
                <X size={15} /> Cancel
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={
                  saving || isImporting || validationErrors.length > 0 || importErrors.length > 0
                }
                className={btnGold}
              >
                {saving ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
                {saving ? "Saving…" : "Save batch"}
              </button>
            </div>
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={Boolean(viewingBatch)}
        onOpenChange={(open) => {
          if (!open) setViewingBatch(null);
        }}
      >
        {viewingBatch && (
          <DialogContent className="max-h-[90vh] w-[96vw] max-w-5xl overflow-y-auto sm:rounded-2xl">
            <DialogHeader className="pr-8 text-left">
              <DialogTitle className="font-display text-xl font-extrabold text-navy">
                {viewingBatch.site || "Unnamed site"}
              </DialogTitle>
              <DialogDescription>
                {monthLabel(viewingBatch.month)} · Foreman {viewingBatch.foreman || "—"} ·{" "}
                {viewingBatch.lines.length} employee(s)
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void sharePayroll(viewingBatch)}
                disabled={sharing}
                className={btnGold}
              >
                <Share2 size={16} /> {sharing ? "Preparing PDF…" : "Share payroll"}
              </button>
              <button
                type="button"
                onClick={() => downloadPayrollBatch(viewingBatch, employees)}
                className={btnOutline}
              >
                <Download size={16} /> Download PDF
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                {
                  label: "Gross",
                  value: viewingBatch.lines.reduce((sum, line) => sum + lineGross(line), 0),
                },
                {
                  label: "Net payroll",
                  value: viewingBatch.lines.reduce((sum, line) => sum + toNum(line.net_salary), 0),
                },
                {
                  label: "Paid",
                  value: viewingBatch.lines.reduce((sum, line) => sum + toNum(line.paid), 0),
                },
                {
                  label: "Balance",
                  value: viewingBatch.lines.reduce(
                    (sum, line) => sum + toNum(line.net_salary) - toNum(line.paid),
                    0,
                  ),
                },
              ].map((total) => (
                <div key={total.label} className="rounded-xl bg-navy-soft/70 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {total.label}
                  </p>
                  <p className="mt-1 font-display text-lg font-extrabold text-navy">
                    {fmt(total.value)}
                  </p>
                </div>
              ))}
            </div>

            <div className="max-h-[52vh] overflow-auto rounded-xl border border-border">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="sticky top-0 bg-navy-soft text-[10px] uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Employee</th>
                    <th className="px-3 py-2.5">Foreman</th>
                    <th className="px-3 py-2.5 text-right">Hours</th>
                    <th className="px-3 py-2.5 text-right">Rate</th>
                    <th className="px-3 py-2.5 text-right">Gross</th>
                    <th className="px-3 py-2.5 text-right">Food</th>
                    <th className="px-3 py-2.5 text-right">Adv deduction</th>
                    <th className="px-3 py-2.5 text-right">New advance</th>
                    <th className="px-3 py-2.5 text-right">Other deduction</th>
                    <th className="px-3 py-2.5 text-right">Net</th>
                    <th className="px-3 py-2.5 text-right">Paid</th>
                    <th className="px-3 py-2.5 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {viewingBatch.lines.map((line, index) => {
                    const employee = employees.find(
                      (item) => String(item.id) === String(line.employee_id),
                    );
                    return (
                      <tr
                        key={line.id ?? `${line.employee_id}-${index}`}
                        className="border-t border-border"
                      >
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-navy">
                            {employee?.name ?? "Unknown employee"}
                          </p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">
                            {employee?.trade ?? "—"} · ID {empIdLabel(employees, line.employee_id)}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          {line.foreman || viewingBatch.foreman || "—"}
                        </td>
                        <td className="px-3 py-2.5 text-right">{fmt(toNum(line.hours))}</td>
                        <td className="px-3 py-2.5 text-right">{fmt(toNum(line.rate))}</td>
                        <td className="px-3 py-2.5 text-right font-medium">
                          {fmt(lineGross(line))}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {fmt(toNum(line.food_deduction))}
                        </td>
                        <td className="px-3 py-2.5 text-right">{fmt(toNum(line.prev_advance))}</td>
                        <td className="px-3 py-2.5 text-right">
                          <NewAdvanceValue value={line.new_advance} />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {fmt(toNum(line.other_deduction))}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold text-money">
                          {fmt(toNum(line.net_salary))}
                        </td>
                        <td className="px-3 py-2.5 text-right">{fmt(toNum(line.paid))}</td>
                        <td className="px-3 py-2.5 text-right font-semibold">
                          {fmt(toNum(line.net_salary) - toNum(line.paid))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </DialogContent>
        )}
      </Dialog>

      <div className="space-y-3">
        {monthBatches.length === 0 && !draft && (
          <div className={card + " p-8 text-center text-sm text-slate-400"}>
            No payroll batches for {monthLabel(month)} yet.
          </div>
        )}
        {monthBatches.map((b) => {
          const net = b.lines.reduce((s, l) => s + toNum(l.net_salary), 0);
          const paid = b.lines.reduce((s, l) => s + toNum(l.paid), 0);
          const newAdvanceTotal = b.lines.reduce((sum, line) => sum + toNum(line.new_advance), 0);
          const newAdvanceCount = b.lines.filter((line) => toNum(line.new_advance) > 0).length;
          const attendanceChanges = b.attendance_snapshot
            ? diffPayrollAttendance(
                b.attendance_snapshot,
                monthAttendanceSnapshot,
                new Set(
                  monthBatches.flatMap((item) =>
                    item.lines.map((line) => Number(line.employee_id)),
                  ),
                ),
              ).length
            : 0;
          return (
            <div
              key={b.id}
              className={card + " mobile-batch-card flex flex-wrap items-center gap-3 p-4"}
            >
              <div className="flex-1">
                <p className="text-sm font-bold text-navy">{b.site || "Unnamed site"}</p>
                <p className="text-xs text-muted-foreground">
                  Foreman {b.foreman || "—"} · {b.lines.length} employees · {monthLabel(b.month)} ·{" "}
                  {b.status}
                </p>
                {attendanceChanges > 0 && (
                  <span className="mt-1 inline-flex rounded-md bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-800">
                    Stale · {attendanceChanges} attendance change
                    {attendanceChanges === 1 ? "" : "s"}
                  </span>
                )}
                {newAdvanceCount > 0 && (
                  <p className="mt-1 inline-flex rounded-md bg-gold/15 px-2 py-1 text-[11px] font-extrabold text-warn">
                    {newAdvanceCount} new advance{newAdvanceCount === 1 ? "" : "s"} ·{" "}
                    {fmt(newAdvanceTotal)} OMR
                  </p>
                )}
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase text-slate-500">Net / Paid</p>
                <p className="text-sm font-extrabold text-money">
                  {fmt(net)} / {fmt(paid)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingBatch(b)}
                className={btnOutline}
                aria-label={`View ${b.site || "payroll batch"} details`}
              >
                <Eye size={14} /> View
              </button>
              {!isPayrollBatchFinalized(b) && (b.lines.length === 0 || canEditPayrollEmployees(b)) &&
                (canDelete || ["DRAFT", "REVIEW"].includes(b.status)) && (
                  <button onClick={() => startEdit(b)} className={btnPrimary}>
                    <Pencil size={14} /> Edit
                  </button>
                )}
              {canDelete && canTransitionPayrollStatus(b, "REVIEW") && b.status === "DRAFT" && (
                <button
                  type="button"
                  onClick={() => void changeStatus(b, "REVIEW")}
                  className={btnOutline}
                >
                  <CheckCircle2 size={14} /> Submit review
                </button>
              )}
              {canDelete && canTransitionPayrollStatus(b, "APPROVED") && b.status === "REVIEW" && (
                <>
                  {canTransitionPayrollStatus(b, "DRAFT") && (
                  <button
                    type="button"
                    onClick={() => void changeStatus(b, "DRAFT")}
                    className={btnOutline}
                  >
                    Return to draft
                  </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void changeStatus(b, "APPROVED")}
                    className={btnPrimary}
                  >
                    Approve
                  </button>
                </>
              )}
              {canDelete &&
                !b.paid_at && !b.paid_by &&
                ["APPROVED", "LOCKED"].includes(b.status) && (
                  <button
                    type="button"
                    onClick={() => void changeStatus(b, "PAID")}
                    className={btnPrimary}
                  >
                    Mark paid
                  </button>
                )}
                {b.lines.some(hasLinePayment) && !isPayrollBatchFinalized(b) && (
                  <p className="mt-1 text-xs font-semibold text-muted-foreground">{b.lines.filter(hasLinePayment).length} employee(s) payment-protected · unpaid employees editable</p>
                )}
              {canDelete && canDeleteUnpaidPayroll(b) && (
                <button
                  type="button"
                  aria-label={`Delete ${b.site || "payroll batch"} ${b.status} batch`}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Delete unpaid ${b.status.toLowerCase()} payroll for ${b.site} in ${monthLabel(b.month)}? This permanently removes this batch and its deductions. Paid batches are protected.`,
                      )
                    )
                      onDelete(b.id);
                  }}
                  className={btnOutline + " hover:border-danger hover:text-danger"}
                >
                  <Trash2 size={14} /> Delete
                </button>
              )}
            </div>
          );
        })}
      </div>
      <Dialog
        open={refreshReview !== null}
        onOpenChange={(open) => {
          if (!open && !refreshing) {
            setRefreshReview(null);
            setRefreshSelection(new Set());
          }
        }}
      >
        <DialogContent className="flex max-h-[92vh] w-[96vw] max-w-5xl flex-col overflow-hidden sm:rounded-2xl">
          <DialogHeader className="pr-8 text-left">
            <DialogTitle className="font-display text-xl font-extrabold text-navy">
              Refresh Payroll
            </DialogTitle>
            <DialogDescription>
              {refreshReview
                ? `${refreshReview.batch.site} · ${monthLabel(refreshReview.batch.month)}. Select attendance changes to apply; hours are recalculated across affected site batches.`
                : "Compare saved payroll attendance with current attendance."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-end gap-3 border-b border-border py-3">
            <label className="flex-1 text-xs font-semibold text-slate-600">
              Filter employee
              <input
                value={refreshEmployeeFilter}
                onChange={(event) => setRefreshEmployeeFilter(event.target.value)}
                className={input + " mt-1"}
                placeholder="Name or employee ID"
              />
            </label>
            <label className="w-full text-xs font-semibold text-slate-600 sm:w-56">
              Filter site
              <select
                value={refreshSiteFilter}
                onChange={(event) => setRefreshSiteFilter(event.target.value)}
                className={select + " mt-1"}
              >
                <option value="">All sites</option>
                {refreshSites.map((siteName) => (
                  <option key={siteName} value={siteName}>
                    {siteName}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 pb-2 text-xs font-semibold text-slate-600">
              <input
                type="checkbox"
                checked={
                  visibleRefreshDiffs.length > 0 &&
                  visibleRefreshDiffs.every((diff) => refreshSelection.has(diff.id))
                }
                onChange={(event) => {
                  setRefreshSelection((current) => {
                    const next = new Set(current);
                    visibleRefreshDiffs.forEach((diff) => {
                      if (event.target.checked) next.add(diff.id);
                      else next.delete(diff.id);
                    });
                    return next;
                  });
                }}
              />
              Select all visible
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {visibleRefreshDiffs.length ? (
              <table className="w-full min-w-[720px] text-sm">
                <thead className="sticky top-0 bg-navy-soft text-left text-[10px] font-bold uppercase text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2">Select</th>
                    <th className="px-2 py-2">Employee</th>
                    <th className="px-2 py-2">Date</th>
                    <th className="px-2 py-2">Field</th>
                    <th className="px-2 py-2">Old value → New value</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRefreshDiffs.map((diff) => {
                    const employee = employees.find((item) => item.id === diff.employeeId);
                    return (
                      <tr key={diff.id} className="border-b border-border">
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={refreshSelection.has(diff.id)}
                            onChange={(event) => {
                              setRefreshSelection((current) => {
                                const next = new Set(current);
                                if (event.target.checked) next.add(diff.id);
                                else next.delete(diff.id);
                                return next;
                              });
                            }}
                            aria-label={`Apply ${diff.field} change for ${employee?.name ?? diff.employeeId}`}
                          />
                        </td>
                        <td className="px-2 py-2 font-semibold text-navy">
                          {employee?.name ?? `#${diff.employeeId}`}
                        </td>
                        <td className="px-2 py-2">{diff.workDate || "—"}</td>
                        <td className="px-2 py-2">{diff.field}</td>
                        <td className="px-2 py-2">
                          <span className="text-muted-foreground">{diff.oldValue}</span>
                          {" → "}
                          <span className="font-semibold text-navy">{diff.newValue}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <p className="p-8 text-center text-sm text-muted-foreground">
                {refreshReview?.diffs.length
                  ? "No attendance changes match these filters."
                  : "Attendance is up to date; no missing payroll employees were found."}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <button
              type="button"
              className={btnOutline}
              disabled={refreshing}
              onClick={() => setRefreshReview(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className={btnGold}
              disabled={!refreshSelection.size || refreshing}
              onClick={() => {
                setRefreshing(true);
                void applyRefresh().finally(() => setRefreshing(false));
              }}
            >
              {refreshing ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <RefreshCw size={15} />
              )}
              {refreshing ? "Refreshing…" : `Apply ${refreshSelection.size} selected`}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
