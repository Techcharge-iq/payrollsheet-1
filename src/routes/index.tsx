import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  BarChart2,
  CheckCircle2,
  ClipboardList,
  FileDown,
  FileSpreadsheet,
  History,
  Save,
  Users,
  Banknote,
  BriefcaseBusiness,
  AlertTriangle,
  CalendarDays,
  Clock3,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Plus,
  Search,
  Menu,
  X,
  UserRound,
  Stethoscope,
  Trash2,
  MapPin,
} from "lucide-react";
import type { Session } from "@supabase/supabase-js";

import { LoginPage } from "@/components/payroll/LoginPage";
import { PasswordUpdatePage } from "@/components/payroll/LoginPage";
import { getNativeAuthCallbackCode } from "@/lib/native-auth-callback";
const EmployeesTab = lazy(() =>
  import("@/components/payroll/EmployeesTab").then((module) => ({
    default: module.EmployeesTab,
  })),
);
const PayrollTab = lazy(() =>
  import("@/components/payroll/PayrollTab").then((module) => ({ default: module.PayrollTab })),
);
const HistoryTab = lazy(() =>
  import("@/components/payroll/HistoryTab").then((module) => ({ default: module.HistoryTab })),
);
const SlipsTab = lazy(() =>
  import("@/components/payroll/SlipsTab").then((module) => ({ default: module.SlipsTab })),
);
const CostTab = lazy(() =>
  import("@/components/payroll/CostTab").then((module) => ({ default: module.CostTab })),
);
const AdvancesTab = lazy(() =>
  import("@/components/payroll/AdvancesTab").then((module) => ({ default: module.AdvancesTab })),
);
const AuditHistoryTab = lazy(() =>
  import("@/components/payroll/AuditHistoryTab").then((module) => ({
    default: module.AuditHistoryTab,
  })),
);
const TimesheetsTab = lazy(() =>
  import("@/components/payroll/TimesheetsTab").then((module) => ({
    default: module.TimesheetsTab,
  })),
);
const DashboardTab = lazy(() =>
  import("@/components/payroll/DashboardTab").then((module) => ({
    default: module.DashboardTab,
  })),
);
const AttendanceReportTab = lazy(() =>
  import("@/components/payroll/AttendanceReportTab").then((module) => ({
    default: module.AttendanceReportTab,
  })),
);
const WorkforceTab = lazy(() =>
  import("@/components/payroll/WorkforceTab").then((module) => ({
    default: module.WorkforceTab,
  })),
);
const WpsExportTab = lazy(() =>
  import("@/components/payroll/WpsExportTab").then((module) => ({
    default: module.WpsExportTab,
  })),
);
const DiagnosticsTab = lazy(() =>
  import("@/components/payroll/DiagnosticsTab").then((m) => ({ default: m.DiagnosticsTab })),
);
const ManagementTab = lazy(() =>
  import("@/components/payroll/ManagementTab").then((module) => ({
    default: module.ManagementTab,
  })),
);
const DeleteOnlyTab = lazy(() =>
  import("@/components/payroll/DeleteOnlyTab").then((module) => ({
    default: module.DeleteOnlyTab,
  })),
);
const PayrollPaymentControlTab = lazy(() =>
  import("@/components/payroll/PayrollPaymentControlTab").then((module) => ({
    default: module.PayrollPaymentControlTab,
  })),
);
const ForemanFundsTab = lazy(() =>
  import("@/components/payroll/ForemanFundsTab").then((module) => ({
    default: module.ForemanFundsTab,
  })),
);
const SiteMap = lazy(() =>
  import("@/components/sites/SiteMap").then((module) => ({
    default: module.SiteMap,
  })),
);
import {
  EmployeeModal,
  type EmployeeForm,
  type ModalMode,
} from "@/components/payroll/EmployeeModal";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import {
  useBatches,
  useDeleteBatch,
  useEmployees,
  useSaveBatch,
  useSaveEmployee,
  useAdvances,
  useSaveAdvance,
  useDeleteAdvance,
  useSaveTimesheets,
  useUpdateBatchStatus,
} from "@/lib/payroll-data";
import type { AdvanceTx, Employee, PayrollBatch, PayrollBatchStatus } from "@/lib/payroll";
import { db, dbAny } from "@/integrations/supabase/external-client";
import { clearPayrollCacheUser, initializePayrollCache } from "@/lib/payroll-cache";

const TITLE = "Site Payroll Manager — Wages, Advances & Salary Slips";
const DESCRIPTION =
  "Manage site workers, monthly payroll batches, advance carry-forward, cost allocation and downloadable PDF salary slips in one elegant dashboard.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthGate,
});

const TABS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "employees", label: "Employees", icon: Users },
  { id: "workforce", label: "Workforce & Leave", icon: BriefcaseBusiness },
  { id: "payroll", label: "Monthly Payroll", icon: Save },
  { id: "payment-control", label: "Payroll Payment Control", icon: Banknote },
  { id: "foreman-funds", label: "Foreman Funds", icon: Banknote },
  { id: "timesheets", label: "Daily Timesheets", icon: Clock3 },
  { id: "attendance", label: "Attendance Report", icon: CalendarDays },
  { id: "sites", label: "GIS Site Map", icon: MapPin },
  { id: "advances", label: "Advances", icon: Banknote },
  { id: "history", label: "Employee History", icon: History },
  { id: "slips", label: "Salary Slips", icon: FileDown },
  { id: "cost", label: "Cost Allocation", icon: BarChart2 },
  { id: "wps", label: "WPS Export", icon: FileSpreadsheet },
  { id: "audit", label: "Audit Log", icon: ClipboardList, adminOnly: true },
  { id: "managing", label: "Managing", icon: UserRound, adminOnly: true },
  { id: "diagnostics", label: "Diagnostics", icon: Stethoscope, adminOnly: true },
  { id: "deletions", label: "Delete records", icon: Trash2, deleteOnly: true },
] as const;

type TabId = (typeof TABS)[number]["id"];

const emptyForm: EmployeeForm = {
  name: "",
  trade: "HELPER",
  id_number: "",
  hourly_rate: "",
  default_food_deduction: "",
  food_deduction_enabled: false,
  status: "Active",
};

function AuthGate() {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [roleLoading, setRoleLoading] = useState(false);
  const [roleError, setRoleError] = useState("");
  const [nativeAuthNotice, setNativeAuthNotice] = useState("");
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const currentUserId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    const { data: listener } = db.auth.onAuthStateChange((event, nextSession) => {
      if (event === "SIGNED_OUT" && currentUserId.current) {
        void clearPayrollCacheUser(currentUserId.current).catch((error: unknown) => {
          console.error("Could not clear signed-out payroll data from this browser.", error);
        });
      }
      if (Capacitor.isNativePlatform() && event === "PASSWORD_RECOVERY") {
        setPasswordRecovery(true);
      } else if (event === "SIGNED_OUT") {
        setPasswordRecovery(false);
      }
      setSession(nextSession);
      setAuthLoading(false);
    });

    void db.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setRoleError(error.message);
      setSession(data.session);
      setAuthLoading(false);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let removeListener: (() => Promise<void>) | undefined;
    const processedCodes = new Set<string>();
    const processCallback = async (rawUrl: string) => {
      try {
        const code = getNativeAuthCallbackCode(rawUrl);
        if (!code || processedCodes.has(code)) return;
        processedCodes.add(code);
        const { error } = await db.auth.exchangeCodeForSession(code);
        if (error) throw error;
        if (active) setNativeAuthNotice("");
      } catch (error) {
        console.error("Could not complete the native authentication callback.", error);
        if (active) setNativeAuthNotice("That sign-in link is invalid or has expired.");
      }
    };

    void App.addListener("appUrlOpen", ({ url }) => {
      void processCallback(url);
    })
      .then(async (listener) => {
        if (!active) {
          await listener.remove();
          return;
        }
        removeListener = () => listener.remove();
        const launchUrl = await App.getLaunchUrl();
        if (launchUrl?.url) await processCallback(launchUrl.url);
      })
      .catch((error: unknown) => {
        console.error("Could not initialize native authentication links.", error);
        if (active) setNativeAuthNotice("Secure sign-in links are unavailable. Please try again.");
      });

    return () => {
      active = false;
      if (removeListener) void removeListener();
    };
  }, []);

  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (currentUserId.current !== userId) {
      queryClient.clear();
      currentUserId.current = userId;
    }

    if (!userId) {
      setRole(null);
      setRoleError("");
      setRoleLoading(false);
      return;
    }

    let active = true;
    setRole(null);
    setRoleError("");
    setRoleLoading(true);
    void db
      .from("users")
      .select("role,is_active")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        setRole(data?.is_active ? data.role : null);
        setRoleError(error?.message ?? "");
        setRoleLoading(false);
      });

    return () => {
      active = false;
    };
  }, [queryClient, userId]);

  if (authLoading || (userId && roleLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm font-semibold text-muted-foreground">
        Checking secure access…
      </div>
    );
  }

  if (!session) return <LoginPage authNotice={nativeAuthNotice} />;

  if (passwordRecovery && Capacitor.isNativePlatform()) {
    return <PasswordUpdatePage onComplete={() => setPasswordRecovery(false)} />;
  }

  if (roleError || !role || !["admin", "hr", "manager", "foreman"].includes(role)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <section className="w-full max-w-lg rounded-2xl border border-border bg-card p-7 text-center shadow-lg">
          <h1 className="font-display text-xl font-extrabold text-navy">Access not configured</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {roleError
              ? `We could not verify your payroll role: ${roleError}`
              : "Your account does not have an authorized payroll role. Ask your payroll administrator to assign access."}
          </p>
          <button
            onClick={() => void db.auth.signOut()}
            className="mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:bg-navy-dark"
          >
            <LogOut size={15} /> Sign out
          </button>
        </section>
      </main>
    );
  }

  return <Dashboard role={role} email={session.user.email ?? ""} userId={session.user.id} />;
}

function Dashboard({
  role,
  email,
  userId,
}: {
  role: "admin" | "hr" | string;
  email: string;
  userId: string;
}) {
  const queryClient = useQueryClient();
  const canAccessDeletePage = email.trim().toLowerCase() === "iqbalussain@gmail.com";
  const [tab, setTab] = useState<TabId>(role === "foreman" ? "timesheets" : "overview");
  const [timesheetMode, setTimesheetMode] = useState<"manual" | "photo">("manual");
  const [mode, setMode] = useState<ModalMode>(null);
  const [form, setForm] = useState<EmployeeForm>(emptyForm);
  const [duplicateIdError, setDuplicateIdError] = useState("");
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);
  const [registeringPasskey, setRegisteringPasskey] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cacheState, setCacheState] = useState<"loading" | "ready" | "error">("loading");
  const [cacheError, setCacheError] = useState("");
  const [cacheAttempt, setCacheAttempt] = useState(0);
  const attendanceDirtyRef = useRef(false);
  const tabHistoryRef = useRef<TabId[]>([]);
  const activeTab = TABS.find((item) => item.id === tab);

  const cacheReady = cacheState === "ready";
  const employeesQuery = useEmployees(cacheReady);
  const needsPayrollHistory =
    ["overview", "history", "slips", "advances", "deletions", "payment-control", "foreman-funds"].includes(tab) ||
    mode !== null;
  const batchesQuery = useBatches(undefined, cacheReady && needsPayrollHistory);
  const saveEmployee = useSaveEmployee();
  const canDelete = role === "admin";
  const foodSettingsQuery = useQuery({
    queryKey: ["payroll_settings", "default_food_deduction"],
    enabled: cacheReady && ["admin", "hr"].includes(role),
    queryFn: async () => {
      const { data, error } = await dbAny
        .from("payroll_settings")
        .select("default_food_deduction")
        .eq("singleton", true)
        .maybeSingle();
      if (error) throw error;
      return Number(
        (data as { default_food_deduction?: number | null } | null)?.default_food_deduction ?? 0,
      );
    },
  });
  const saveFoodDefault = useMutation({
    mutationFn: async (value: number) => {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error("Food deduction default must be zero or greater.");
      }
      const { error } = await dbAny
        .from("payroll_settings")
        .update({ default_food_deduction: value })
        .eq("singleton", true);
      if (error) throw error;
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: ["payroll_settings", "default_food_deduction"],
      }),
  });
  const availableTabs = TABS.filter((item) => {
    if ("deleteOnly" in item && item.deleteOnly) return canAccessDeletePage;
    if ("adminOnly" in item && item.adminOnly && !canDelete) return false;
    if (role === "foreman")
      return ["timesheets", "workforce", "sites", "foreman-funds"].includes(item.id);
    if (role === "manager") {
      return [
        "overview",
        "workforce",
        "payroll",
        "payment-control",
        "foreman-funds",
        "timesheets",
        "attendance",
        "sites",
        "advances",
        "history",
        "slips",
        "cost",
      ].includes(item.id);
    }
    return true;
  });
  const saveBatch = useSaveBatch(canDelete);
  const updateBatchStatus = useUpdateBatchStatus();
  const deleteBatch = useDeleteBatch();
  const advancesQuery = useAdvances(cacheReady);
  const saveTimesheets = useSaveTimesheets();
  const saveAdvance = useSaveAdvance();
  const deleteAdvance = useDeleteAdvance();

  useEffect(() => {
    let active = true;
    let stop: (() => Promise<void>) | undefined;
    setCacheState("loading");
    setCacheError("");
    void initializePayrollCache(userId, queryClient, (message) =>
      setToast({ msg: message, tone: "warn" }),
    )
      .then((dispose) => {
        stop = dispose;
        if (active) {
          setCacheState("ready");
        } else {
          void dispose();
        }
      })
      .catch((error: unknown) => {
        if (active) {
          console.error("Could not initialize the local payroll cache.", error);
          setCacheError(error instanceof Error ? error.message : String(error));
          setCacheState("error");
        }
      });
    return () => {
      active = false;
      if (stop) void stop();
    };
  }, [cacheAttempt, queryClient, userId]);

  const employees: Employee[] = employeesQuery.data ?? [];
  const batches: PayrollBatch[] = batchesQuery.data ?? [];
  const advances: AdvanceTx[] = advancesQuery.data ?? [];

  const notify = (msg: string, tone: "ok" | "warn" = "ok") => setToast({ msg, tone });
  const navigateToTab = useCallback(
    (nextTab: TabId) => {
      if (
        tab === "timesheets" &&
        nextTab !== tab &&
        attendanceDirtyRef.current &&
        !window.confirm("Discard unsaved attendance changes?")
      ) {
        return;
      }
      if (nextTab !== tab) tabHistoryRef.current.push(tab);
      attendanceDirtyRef.current = false;
      setTab(nextTab);
    },
    [tab],
  );

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let removeListener: (() => Promise<void>) | undefined;
    void App.addListener("backButton", ({ canGoBack }) => {
      if (commandOpen) {
        setCommandOpen(false);
        return;
      }
      if (mode) {
        setMode(null);
        return;
      }
      if (mobileMenuOpen) {
        setMobileMenuOpen(false);
        return;
      }

      const previousTab = tabHistoryRef.current.pop();
      if (previousTab) {
        if (
          tab === "timesheets" &&
          attendanceDirtyRef.current &&
          !window.confirm("Discard unsaved attendance changes?")
        ) {
          tabHistoryRef.current.push(previousTab);
          return;
        }
        attendanceDirtyRef.current = false;
        setTab(previousTab);
        return;
      }
      if (canGoBack) {
        window.history.back();
        return;
      }
      void App.minimizeApp().catch((error: unknown) => {
        console.error("Could not minimize the native app.", error);
      });
    })
      .then((listener) => {
        if (active) removeListener = () => listener.remove();
        else void listener.remove();
      })
      .catch((error: unknown) => {
        console.error("Could not initialize native back navigation.", error);
      });

    return () => {
      active = false;
      if (removeListener) void removeListener();
    };
  }, [commandOpen, mode, mobileMenuOpen, tab]);

  const addPasskey = async () => {
    setRegisteringPasskey(true);
    try {
      const { error } = await db.auth.registerPasskey();
      if (error) {
        notify(`Could not add passkey: ${error.message}`, "warn");
      } else {
        notify("Passkey added. You can now use it to sign in.");
      }
    } catch (error) {
      notify(
        `Could not add passkey: ${error instanceof Error ? error.message : "Please try again."}`,
        "warn",
      );
    } finally {
      setRegisteringPasskey(false);
    }
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const openFor = (employee: Employee, next: ModalMode) => {
    setDuplicateIdError("");
    setForm({
      id: employee.id,
      name: employee.name,
      trade: employee.trade,
      id_number: employee.id_number,
      hourly_rate: employee.hourly_rate,
      default_food_deduction: employee.default_food_deduction,
      food_deduction_enabled: Number(employee.default_food_deduction) > 0,
      status: employee.status,
    });
    setMode(next);
  };

  const submitEmployee = () => {
    if (!form.name.trim()) {
      notify("Employee name is required.", "warn");
      return;
    }
    const normalizedId = form.id_number.trim().toLowerCase();
    const duplicate = normalizedId
      ? employees.find(
          (employee) =>
            employee.id !== form.id && employee.id_number.trim().toLowerCase() === normalizedId,
        )
      : undefined;
    if (duplicate) {
      setDuplicateIdError(
        `ID “${form.id_number.trim()}” is already assigned to ${duplicate.name} (employee #${duplicate.id}). Choose a unique ID number.`,
      );
      return;
    }
    setDuplicateIdError("");
    saveEmployee.mutate(
      {
        ...(form.id ? { id: form.id } : {}),
        name: form.name.trim(),
        trade: form.trade,
        id_number: form.id_number,
        hourly_rate: Number(form.hourly_rate) || 0,
        default_food_deduction: Number(form.default_food_deduction) || 0,
        status: form.status,
      },
      {
        onSuccess: () => {
          notify(`${form.name.trim()} ${form.id ? "updated" : "added"}.`);
          setDuplicateIdError("");
          setMode(null);
        },
        onError: (error) => {
          const saveError = error as Error & { code?: string };
          const message = saveError.message || "Could not save employee.";
          if (
            saveError.code === "23505" ||
            /employees_id_number_normalized_unique_idx/i.test(message)
          ) {
            setDuplicateIdError(
              `ID “${form.id_number.trim()}” is already assigned to another employee. Choose a unique ID number.`,
            );
            return;
          }
          notify(message, "warn");
        },
      },
    );
  };

  const error =
    employeesQuery.error ?? batchesQuery.error ?? advancesQuery.error ?? foodSettingsQuery.error;
  const commandActions = useMemo(
    () =>
      [
        {
          id: "new-employee",
          label: "New employee",
          description: "Create a new worker profile",
          shortcut: "N",
          action: () => {
            setForm(emptyForm);
            setMode("new");
            navigateToTab("employees");
          },
        },
        {
          id: "employees",
          label: "Open employees",
          description: "Review the employee master list",
          shortcut: "E",
          action: () => navigateToTab("employees"),
        },
        {
          id: "deletions",
          label: "Delete payroll, sites, and employees",
          description: "Open the restricted deletion screen",
          shortcut: "D",
          action: () => navigateToTab("deletions"),
        },
        {
          id: "payroll",
          label: "Open payroll",
          description: "Manage monthly payroll batches",
          shortcut: "P",
          action: () => navigateToTab("payroll"),
        },
        {
          id: "timesheets",
          label: "Open timesheets",
          description: "Review daily attendance entries",
          shortcut: "T",
          action: () => navigateToTab("timesheets"),
        },
        {
          id: "attendance",
          label: "Open attendance report",
          description: "View labor and attendance metrics",
          shortcut: "A",
          action: () => navigateToTab("attendance"),
        },
        {
          id: "advances",
          label: "Open advances",
          description: "Track outstanding employee advances",
          shortcut: "V",
          action: () => navigateToTab("advances"),
        },
        {
          id: "history",
          label: "Open history",
          description: "See employee payroll history and balances",
          shortcut: "H",
          action: () => navigateToTab("history"),
        },
        {
          id: "slips",
          label: "Open salary slips",
          description: "Generate and download payslips",
          shortcut: "S",
          action: () => navigateToTab("slips"),
        },
        {
          id: "cost",
          label: "Open cost allocation",
          description: "Review labour and site cost reporting",
          shortcut: "C",
          action: () => navigateToTab("cost"),
        },
        ...(canDelete
          ? [
              {
                id: "managing",
                label: "Open user and project management",
                description: "Manage accounts, roles, and projects",
                shortcut: "M",
                action: () => navigateToTab("managing"),
              },
            ]
          : []),
        ...(canDelete
          ? [
              {
                id: "audit",
                label: "Open audit log",
                description: "Review payroll changes and transactions",
                shortcut: "L",
                action: () => navigateToTab("audit"),
              },
            ]
          : []),
      ].filter((action) => availableTabs.some((item) => item.id === action.id)),
    [availableTabs, canDelete, navigateToTab],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
      if (event.key === "Escape") {
        setCommandOpen(false);
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (cacheState === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4 text-sm font-semibold text-muted-foreground">
        Syncing payroll data…
      </main>
    );
  }

  if (cacheState === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <section className="w-full max-w-lg rounded-2xl border border-danger/30 bg-card p-6 text-center shadow-lg">
          <h1 className="font-display text-lg font-extrabold text-navy">
            Payroll data could not sync
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The app could not refresh its local data from Supabase. Check your connection and retry.
          </p>
          {cacheError && (
            <p className="mt-2 wrap-break-word text-xs text-danger" role="alert">
              {cacheError}
            </p>
          )}
          <button
            type="button"
            onClick={() => setCacheAttempt((attempt) => attempt + 1)}
            className="mt-5 rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy-dark"
          >
            Retry sync
          </button>
        </section>
      </main>
    );
  }

  return (
    <div className="workstation-shell min-h-screen bg-canvas font-sans text-foreground">
      <nav
        id="application-menu"
        className={`no-print floating-menu ${mobileMenuOpen ? "is-open" : ""}`}
        aria-label="Application menu"
      >
        <div className="floating-menu-brand">
          <span className="floating-menu-brand-icon">
            <BriefcaseBusiness size={19} />
          </span>
          <span className="floating-menu-brand-label">Payroll Studio</span>
        </div>
        <button
          type="button"
          className="floating-menu-trigger"
          aria-controls="application-menu-links"
          aria-expanded={mobileMenuOpen}
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          {mobileMenuOpen ? <X size={19} /> : <Menu size={19} />}
          <span>{mobileMenuOpen ? "Close menu" : `Menu · ${activeTab?.label ?? "Navigate"}`}</span>
        </button>
        <div id="application-menu-links" className="floating-menu-links">
          {availableTabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={(event) => {
                navigateToTab(id);
                setMobileMenuOpen(false);
                if (event.detail > 0) event.currentTarget.blur();
              }}
              aria-label={label}
              aria-current={tab === id ? "page" : undefined}
              title={label}
              className={`floating-menu-button ${tab === id ? "is-active" : ""}`}
            >
              <Icon size={19} strokeWidth={tab === id ? 2.5 : 2} />
              <span className="floating-menu-mobile-label">{label}</span>
              <span className="floating-menu-tooltip">{label}</span>
            </button>
          ))}
        </div>
        <div className="floating-menu-tools">
          <button
            type="button"
            onClick={(event) => {
              setMobileMenuOpen(false);
              setCommandOpen(true);
              if (event.detail > 0) event.currentTarget.blur();
            }}
            aria-label="Search and commands"
            title="Search / commands (Ctrl+K)"
            className="floating-menu-button"
          >
            <Search size={18} />
            <span className="floating-menu-mobile-label">Search / commands</span>
            <span className="floating-menu-tooltip">Search / commands</span>
          </button>
          <button
            type="button"
            onClick={(event) => {
              setMobileMenuOpen(false);
              if (event.detail > 0) event.currentTarget.blur();
              void addPasskey();
            }}
            disabled={registeringPasskey}
            aria-label="Add passkey"
            title={registeringPasskey ? "Adding passkey…" : "Add passkey"}
            className="floating-menu-button"
          >
            <KeyRound size={18} />
            <span className="floating-menu-mobile-label">Add passkey</span>
            <span className="floating-menu-tooltip">
              {registeringPasskey ? "Adding passkey…" : "Add passkey"}
            </span>
          </button>
          <button
            type="button"
            onClick={(event) => {
              setMobileMenuOpen(false);
              if (event.detail > 0) event.currentTarget.blur();
              void db.auth.signOut();
            }}
            aria-label={`Sign out ${email}`}
            title={`Sign out ${email}`}
            className="floating-menu-button floating-menu-signout"
          >
            <LogOut size={18} />
            <span className="floating-menu-mobile-label">Sign out</span>
            <span className="floating-menu-tooltip">Sign out · {role}</span>
          </button>
        </div>
      </nav>
      <div className="workstation-content min-w-0">
        {error && (
          <p className="mb-4 flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
            <AlertTriangle size={15} /> {(error as Error).message}
          </p>
        )}

        <Suspense
          fallback={
            <div className="rounded-xl border border-border bg-card p-8 text-center text-sm font-medium text-muted-foreground">
              Loading section…
            </div>
          }
        >
          <main key={tab} className="mobile-screen-enter">
            {tab === "overview" && (
              <DashboardTab
                employees={employees}
                batches={batches}
                advances={advances}
                email={email}
                onRecordAttendance={() => {
                  setTimesheetMode("manual");
                  navigateToTab("timesheets");
                }}
                onCameraIntake={() => {
                  setTimesheetMode("photo");
                  navigateToTab("timesheets");
                }}
                onCreatePayroll={() => navigateToTab("payroll")}
                onNewEmployee={() => {
                  setForm(emptyForm);
                  setMode("new");
                  navigateToTab("employees");
                }}
                onAddAdvance={() => navigateToTab("advances")}
              />
            )}
            {tab === "timesheets" && (
              <TimesheetsTab
                employees={employees}
                role={role}
                currentUserId={userId}
                saving={saveTimesheets.isPending}
                onSave={(rows) => saveTimesheets.mutateAsync(rows)}
                onOpenWorkforce={() => navigateToTab("workforce")}
                notify={notify}
                initialMode={timesheetMode}
                onDirtyChange={(dirty) => {
                  attendanceDirtyRef.current = dirty;
                }}
              />
            )}
            {tab === "attendance" && <AttendanceReportTab employees={employees} />}
            {tab === "sites" && <SiteMap />}
            {tab === "workforce" && (
              <WorkforceTab employees={employees} role={role} notify={notify} />
            )}
            {tab === "employees" && (
              <EmployeesTab
                employees={employees}
                batches={batches}
                loading={employeesQuery.isLoading}
                notify={notify}
                onNew={() => {
                  setForm(emptyForm);
                  setMode("new");
                }}
                onView={(e) => openFor(e, "view")}
                onEdit={(e) => openFor(e, "edit")}
              />
            )}

            {tab === "payroll" && (
              <PayrollTab
                employees={employees}
                advances={advances}
                saving={saveBatch.isPending}
                canDelete={canDelete}
                defaultFoodDeduction={foodSettingsQuery.data ?? 0}
                savingFoodDeductionDefault={saveFoodDefault.isPending}
                canManageFoodDeductionDefault={role === "admin"}
                onDefaultFoodDeductionChange={async (value) => {
                  try {
                    await saveFoodDefault.mutateAsync(value);
                    notify("Default food deduction updated.");
                  } catch (error) {
                    notify(
                      error instanceof Error
                        ? error.message
                        : "Could not update food deduction default.",
                      "warn",
                    );
                  }
                }}
                notify={notify}
                onNewEmployee={() => {
                  setForm(emptyForm);
                  setMode("new");
                }}
                onSave={async (batch) => {
                  await saveBatch.mutateAsync(batch);
                  notify("Payroll batch saved.");
                }}
                onStatus={(id: string, status: PayrollBatchStatus) =>
                  updateBatchStatus.mutateAsync({ id, status })
                }
                onDelete={(id) =>
                  deleteBatch.mutate(id, {
                    onSuccess: () => notify("Payroll batch deleted."),
                    onError: (e) => notify((e as Error).message, "warn"),
                  })
                }
              />
            )}

            {tab === "payment-control" && (
              <PayrollPaymentControlTab employees={employees} role={role} notify={notify} />
            )}

            {tab === "foreman-funds" && (
              <ForemanFundsTab employees={employees} role={role} notify={notify} />
            )}

            {tab === "advances" && (
              <AdvancesTab
                employees={employees}
                batches={batches}
                advances={advances}
                saving={saveAdvance.isPending}
                canDelete={canDelete}
                notify={notify}
                onSave={(tx, done) =>
                  saveAdvance.mutate(tx, {
                    onSuccess: () => {
                      notify("Advance saved.");
                      done();
                    },
                    onError: (e) => notify((e as Error).message, "warn"),
                  })
                }
                onDelete={(id) =>
                  deleteAdvance.mutate(id, {
                    onSuccess: () => notify("Advance deleted."),
                    onError: (e) => notify((e as Error).message, "warn"),
                  })
                }
              />
            )}
            {tab === "history" && (
              <HistoryTab employees={employees} batches={batches} advances={advances} />
            )}
            {tab === "slips" && (
              <SlipsTab
                employees={employees}
                batches={batches}
                advances={advances}
                notify={notify}
              />
            )}
            {tab === "cost" && <CostTab employees={employees} notify={notify} />}
            {tab === "wps" && <WpsExportTab employees={employees} role={role} />}
            {tab === "audit" && canDelete && <AuditHistoryTab />}
            {tab === "managing" && canDelete && <ManagementTab currentUserId={userId} />}
            {tab === "diagnostics" && canDelete && <DiagnosticsTab />}
            {tab === "deletions" && canAccessDeletePage && (
              <DeleteOnlyTab
                employees={employees}
                batches={batches}
                onDeleted={(message) => {
                  void queryClient.invalidateQueries();
                  notify(message);
                }}
                onError={(message) => notify(message, "warn")}
              />
            )}
          </main>
        </Suspense>

        {tab === "employees" && (
          <button
            onClick={() => {
              setForm(emptyForm);
              setMode("new");
            }}
            className="mobile-fab"
            aria-label="New employee"
          >
            <Plus size={24} />
          </button>
        )}
      </div>

      <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
        <CommandInput placeholder="Type a command or section name…" />
        <CommandList>
          <CommandEmpty>No command matches your search.</CommandEmpty>
          <CommandGroup heading="Navigation">
            {commandActions.map(({ id, label, description, shortcut, action }) => (
              <CommandItem
                key={id}
                value={`${label} ${description}`}
                onSelect={() => {
                  action();
                  setCommandOpen(false);
                }}
              >
                <Search size={14} />
                <div className="flex-1">
                  <div className="text-sm font-semibold text-foreground">{label}</div>
                  <div className="text-xs text-muted-foreground">{description}</div>
                </div>
                <CommandShortcut>{shortcut}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      <EmployeeModal
        mode={mode}
        form={form}
        saving={saveEmployee.isPending}
        defaultFoodDeduction={foodSettingsQuery.data ?? 0}
        duplicateIdError={duplicateIdError}
        onDismissDuplicateIdError={() => setDuplicateIdError("")}
        batches={batches}
        advances={advances}
        onChange={(field, value) => setForm((current) => ({ ...current, [field]: value }))}
        onClose={() => setMode(null)}
        onSubmit={submitEmployee}
        onSwitchToEdit={() => setMode("edit")}
      />

      {toast && (
        <div
          className={`fixed bottom-24 left-1/2 z-60 flex -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg sm:bottom-5 ${
            toast.tone === "warn" ? "bg-danger" : "bg-money"
          }`}
        >
          {toast.tone === "warn" ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
