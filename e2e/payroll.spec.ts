import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const supabaseUrl = "https://milcjipktyhlwiriujrw.supabase.co";
const userId = "00000000-0000-4000-8000-000000000001";
const foremanUserId = "00000000-0000-4000-8000-000000000002";
const northCampusId = "00000000-0000-4000-8000-000000000010";
const timestamp = "2026-10-05T00:00:00.000Z";

test("Vite server-function POSTs preserve Request semantics through the real dev server", async ({
  page,
}) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { savePayrollLines } = await import("/src/lib/payroll-lines.functions.ts");
    try {
      await savePayrollLines({ data: { rows: [] } });
      return "unexpected success";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

  expect(result).toContain("Unauthorized: No authorization header provided");
});

for (const mobile of [false, true]) {
  test(`attendance saves manually reordered unassigned employees (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    const backend = await mockPayrollBackend(page, "admin");
    const template = backend.state.employees[0];
    if (!template) throw new Error("Missing employee fixture");
    backend.state.employees.push({ ...template, id: 393, name: "Zahir Ali", id_number: "E-393" });
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1068, height: 634 });
    await page.goto("/");
    if (mobile) await expect(page.getByRole("button", { name: /Menu ·/ })).toBeVisible({ timeout: 20_000 });
    else await expect(page.getByRole("navigation", { name: "Application menu" })).toBeAttached({ timeout: 20_000 });
    await openTab(page, "Daily Timesheets", mobile);
    await page.getByRole("button", { name: /North Campus/ }).click();
    const dialog = page.getByRole("dialog", { name: "Daily timesheet editor" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Select employees…" }).click();
    await dialog.getByRole("checkbox", { name: /Asha Khan/ }).check();
    await dialog.getByRole("checkbox", { name: /Zahir Ali/ }).check();
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await dialog.getByRole("button", { name: "Move Zahir Ali up", exact: true }).click();
    await dialog.screenshot({ path: `/tmp/browser/attendance-order-${mobile ? "mobile" : "desktop"}.png` });
    await dialog.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect.poll(() => backend.state.timesheets.length).toBe(2);
    expect(backend.state.timesheets.map((row) => [row["employee_id"], row["sort_order"], row["site"]])).toEqual([[393, 0, "North Campus"], [1, 1, "North Campus"]]);
    await page.reload();
    if (mobile) await expect(page.getByRole("button", { name: /Menu ·/ })).toBeVisible({ timeout: 20_000 });
    else await expect(page.getByRole("navigation", { name: "Application menu" })).toBeAttached({ timeout: 20_000 });
    await openTab(page, "Daily Timesheets", mobile);
    await page.getByRole("button", { name: /North Campus/ }).click();
    await expect(dialog.getByRole("button", { name: "Move Zahir Ali up", exact: true })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Move Asha Khan up", exact: true })).toBeEnabled();
  });
}

interface MockState {
  employees: Array<Record<string, unknown>>;
  payroll_batches: Array<Record<string, unknown>>;
  payroll_lines: Array<Record<string, unknown>>;
  advance_transactions: Array<Record<string, unknown>>;
  timesheets: Array<Record<string, unknown>>;
  payroll_site_allocations: Array<Record<string, unknown>>;
  employee_salary_history: Array<Record<string, unknown>>;
  projects: Array<Record<string, unknown>>;
  manager_project_assignments: Array<Record<string, unknown>>;
  employee_site_assignments: Array<Record<string, unknown>>;
  payroll_settings: Array<Record<string, unknown>>;
}

async function mockPayrollBackend(
  page: Page,
  role: "admin" | "hr" | "foreman",
  failPayrollLineSave = false,
  accountEmail = "payroll@example.test",
) {
  const signedInUserId = role === "foreman" ? foremanUserId : userId;
  const state: MockState = {
    employees: [
      {
        id: 1,
        name: "Asha Khan",
        trade: "HELPER",
        id_number: "E-001",
        hourly_rate: 3,
        default_food_deduction: 0,
        status: "Active",
        created_at: timestamp,
      },
    ],
    payroll_batches: [],
    payroll_lines: [],
    advance_transactions: [],
    timesheets: [],
    payroll_site_allocations: [],
    projects: [
      {
        id: northCampusId,
        name: "North Campus",
        code: "NC",
        location: null,
        notes: null,
        active: true,
        foreman_user_id: foremanUserId,
      },
      {
        id: "00000000-0000-4000-8000-000000000011",
        name: "East Yard",
        code: "EY",
        location: null,
        notes: null,
        active: true,
        foreman_user_id: null,
      },
    ],
    manager_project_assignments: [],
    payroll_settings: [
      {
        singleton: true,
        overtime_multiplier: null,
        default_food_deduction: 0,
        updated_at: timestamp,
        updated_by: null,
      },
    ],
    employee_site_assignments:
      role === "foreman"
        ? [
            {
              employee_id: 1,
              site: "North Campus",
              foreman: "Samir Foreman",
              project_id: northCampusId,
              foreman_user_id: foremanUserId,
              effective_from: "2020-01-01",
              effective_to: null,
            },
          ]
        : [],
    employee_salary_history: [
      {
        id: randomUUID(),
        employee_id: 1,
        hourly_rate: 3,
        effective_on: "2026-10-05",
        created_at: timestamp,
      },
    ],
  };
  const reads = new Map<string, number>();
  let publishRealtime: (
    table: keyof MockState,
    eventType: "INSERT" | "UPDATE" | "DELETE",
    row: Record<string, unknown>,
  ) => void = () => {
    throw new Error("Realtime socket is not connected.");
  };

  await page.addInitScript(
    ({ userId, timestamp, accountEmail }) => {
      const session = {
        access_token: "mock-access-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "mock-refresh-token",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email: accountEmail,
          app_metadata: { provider: "email", providers: ["email"] },
          user_metadata: {},
          created_at: timestamp,
        },
      };
      localStorage.setItem("sb-milcjipktyhlwiriujrw-auth-token", JSON.stringify(session));
    },
    { userId: signedInUserId, timestamp, accountEmail },
  );

  await page.route("**/src/lib/payroll-lines.functions.ts*", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
        import { db } from '/src/integrations/supabase/external-client.ts';
        export async function savePayrollLines({ data }) {
          const { data: rows, error } = await db
            .from('payroll_lines')
            .upsert(data.rows, { onConflict: 'id' })
            .select('*');
          if (error) throw new Error(error.message);
          return { rows };
        }
      `,
    }),
  );

  await page.route(`${supabaseUrl}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/").at(-1) ?? "";
    const method = request.method();

    if (table === "users" && method === "GET") {
      if (url.searchParams.get("role") === "eq.foreman") {
        await route.fulfill({
          json: [
            {
              user_id: "00000000-0000-4000-8000-000000000002",
              email: "foreman@example.test",
              full_name: "Samir Foreman",
              role: "foreman",
              is_active: true,
              created_at: timestamp,
            },
          ],
        });
      } else if (url.searchParams.has("user_id")) {
        await route.fulfill({ json: { role, is_active: true } });
      } else {
        await route.fulfill({
          json: [
            {
              user_id: userId,
              email: "admin@example.test",
              full_name: "Payroll Admin",
              role: "admin",
              is_active: true,
              created_at: timestamp,
            },
            {
              user_id: "00000000-0000-4000-8000-000000000002",
              email: "foreman@example.test",
              full_name: "Samir Foreman",
              role: "foreman",
              is_active: true,
              created_at: timestamp,
            },
          ],
        });
      }
      return;
    }

    if (table in state) {
      const records = state[table as keyof MockState];
      if (method === "GET") {
        if (!url.searchParams.has("id")) {
          reads.set(table, (reads.get(table) ?? 0) + 1);
        }
        let matches = [...records];
        for (const field of ["id", "batch_id", "employee_id", "work_date", "month", "site"] as const) {
          const value = url.searchParams.get(field);
          if (value?.startsWith("eq.")) {
            matches = matches.filter((row) => String(row[field]) === value.slice(3));
          }
        }
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 1000);
        const rows = matches.slice(offset, offset + limit);
        await route.fulfill({
          json: request.headers()["accept"]?.includes("vnd.pgrst.object") ? rows[0] ?? null : rows,
        });
        return;
      }

      if (method === "POST") {
        if (table === "payroll_lines" && failPayrollLineSave) {
          await route.fulfill({
            status: 400,
            json: {
              code: "23514",
              message: "Payroll line violates a database constraint.",
              details: "Check the payroll line values.",
              hint: null,
            },
          });
          return;
        }
        const requestBody = request.postDataJSON() as
          Record<string, unknown> | Array<Record<string, unknown>>;
        const rows = Array.isArray(requestBody) ? requestBody : [requestBody];
        if (
          table === "timesheets" &&
          rows.some((row) => "total_hours" in row || "regular_hours" in row)
        ) {
          await route.fulfill({
            status: 400,
            json: {
              code: "428C9",
              message: "cannot insert a non-DEFAULT value into generated column",
            },
          });
          return;
        }
        const mergeDuplicates = request.headers()["prefer"]?.includes("resolution=merge-duplicates");
        const created = rows.map((row) => {
          const existing = mergeDuplicates
            ? records.find((record) => record["id"] === row["id"])
            : undefined;
          if (existing) return Object.assign(existing, row);
          const inserted = {
            id: row["id"] ?? randomUUID(),
            created_at: timestamp,
            status: table === "payroll_batches" ? "DRAFT" : undefined,
            ...row,
          };
          records.push(inserted);
          return inserted;
        });
        await route.fulfill({
          status: 201,
          json: Array.isArray(requestBody) ? created : created[0],
        });
        return;
      }

      if (method === "PATCH") {
        const patch = request.postDataJSON() as Record<string, unknown>;
        const requestedStatus = patch["status"];
        if (role !== "admin" && requestedStatus) {
          await route.fulfill({
            status: 403,
            json: { message: "Only an administrator can change payroll status." },
          });
          return;
        }
        const idFilter = url.searchParams.get("id")?.replace(/^eq\./, "");
        const updated = records
          .filter((row) => !idFilter || String(row["id"]) === idFilter)
          .map((row) => Object.assign(row, patch));
        const response = request.headers()["accept"]?.includes("vnd.pgrst.object")
          ? (updated[0] ?? null)
          : updated;
        await route.fulfill({
          json: request.headers()["prefer"]?.includes("return=representation") ? response : null,
        });
        return;
      }

      if (method === "DELETE") {
        const idFilter = url.searchParams.get("id")?.replace(/^eq\./, "");
        const retained = records.filter((row) => String(row["id"]) !== idFilter);
        records.splice(0, records.length, ...retained);
        await route.fulfill({ status: 204, body: "" });
        return;
      }
    }

    await route.fulfill({
      status: 404,
      json: { message: `Unexpected Supabase request: ${method} ${url.pathname}` },
    });
  });

  await page.routeWebSocket(
    /wss:\/\/milcjipktyhlwiriujrw\.supabase\.co\/realtime\/v1\/websocket/,
    (socket) => {
      let topic = "";
      const idsByTable = new Map<string, number>();
      socket.onMessage((message) => {
        if (typeof message !== "string") return;
        const packet = JSON.parse(message) as unknown[];
        const event = packet[3];
        if (event === "phx_join") {
          topic = String(packet[2]);
          const joinPayload = packet[4] as {
            config?: { postgres_changes?: Array<Record<string, unknown>> };
          };
          const postgresChanges = (joinPayload.config?.postgres_changes ?? []).map(
            (filter, index) => {
              const id = index + 1;
              idsByTable.set(String(filter["table"]), id);
              return { ...filter, id };
            },
          );
          socket.send(
            JSON.stringify([
              packet[0],
              packet[1],
              packet[2],
              "phx_reply",
              { status: "ok", response: { postgres_changes: postgresChanges } },
            ]),
          );
        } else if (event === "heartbeat") {
          socket.send(
            JSON.stringify([
              packet[0],
              packet[1],
              packet[2],
              "phx_reply",
              { status: "ok", response: {} },
            ]),
          );
        }
      });
      publishRealtime = (table, eventType, row) => {
        const id = idsByTable.get(table);
        if (!topic || !id) throw new Error(`No Realtime binding was registered for ${table}.`);
        socket.send(
          JSON.stringify([
            null,
            null,
            topic,
            "postgres_changes",
            {
              ids: [id],
              data: {
                type: eventType,
                schema: "public",
                table,
                commit_timestamp: timestamp,
                columns: [],
                record: row,
                old_record: row,
                errors: null,
              },
            },
          ]),
        );
      };
    },
  );

  return {
    state,
    reads,
    publishRealtime: (...args: Parameters<typeof publishRealtime>) => publishRealtime(...args),
  };
}

async function openTab(page: Page, label: string, mobile: boolean) {
  if (mobile) {
    await page.getByRole("button", { name: /Menu ·/ }).click();
  } else {
    await page.mouse.move(4, Math.round((await page.evaluate(() => innerHeight)) / 2));
    await page
      .getByRole("navigation", { name: "Application menu" })
      .getByRole("button", { name: label })
      .click();
    return;
  }
  await page
    .getByRole("navigation", { name: "Application menu" })
    .getByRole("button", { name: label })
    .click();
}

test.describe("responsive application navigation and dialogs", () => {
  for (const viewport of [
    { name: "desktop", width: 1440, height: 960, mobile: false },
    { name: "tablet", width: 820, height: 1180, mobile: false },
    { name: "mobile", width: 390, height: 844, mobile: true },
  ]) {
    test(`${viewport.name}: menu navigation and payroll dialog layering`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const backend = await mockPayrollBackend(page, "admin");
      const month = new Date().toISOString().slice(0, 7);
      backend.state.timesheets.push({
        id: randomUUID(),
        employee_id: 1,
        site: "North Campus",
        project_id: northCampusId,
        foreman: "Samir Foreman",
        foreman_user_id: foremanUserId,
        work_date: `${month}-05`,
        status: "PRESENT",
        regular_hours: 8,
        overtime_hours: 0,
      });
      await page.goto("/");
      await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      if (!viewport.mobile) {
        const menuBounds = await page.locator("#application-menu").boundingBox();
        expect(menuBounds?.x).toBeGreaterThanOrEqual(0);
      }

      await openTab(page, "Monthly Payroll", viewport.mobile);
      await openTab(page, "Employees", viewport.mobile);
      await openTab(page, "Monthly Payroll", viewport.mobile);
      for (const table of [
        "employees",
        "payroll_batches",
        "payroll_lines",
        "advance_transactions",
        "timesheets",
        "payroll_site_allocations",
      ]) {
        expect(backend.reads.get(table)).toBe(1);
      }
      await expect(page.getByRole("button", { name: "New payroll batch" })).toHaveCount(0);
      await page.getByLabel("Site for payroll generation").selectOption("North Campus");
      await page.getByRole("button", { name: "Preview Payroll" }).click();
      await expect(page.getByRole("heading", { name: "Payroll preview" })).toBeVisible();
      await page.getByRole("button", { name: "Close preview" }).click();
      await page.getByRole("button", { name: "Generate Batch from Timesheets" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Create payroll batch")).toBeVisible();

      const menuZIndex = await page
        .locator("#application-menu")
        .evaluate((element) => getComputedStyle(element).zIndex);
      const dialogZIndex = await dialog.evaluate((element) => getComputedStyle(element).zIndex);
      expect(Number(dialogZIndex)).toBeGreaterThan(Number(menuZIndex));
      expect(backend.reads.get("payroll_batches")).toBe(1);
      expect(backend.state.payroll_batches).toHaveLength(0);
    });
  }
});

test("all admin sections fit a narrow mobile viewport without page-level horizontal scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await mockPayrollBackend(page, "admin");
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });

  for (const label of [
    "Overview",
    "Employees",
    "Workforce & Leave",
    "Monthly Payroll",
    "Daily Timesheets",
    "Attendance Report",
    "Advances",
    "Employee History",
    "Salary Slips",
    "Cost Allocation",
    "WPS Export",
    "Audit Log",
    "Managing",
  ]) {
    await openTab(page, label, true);
    await expect(page.locator("main.mobile-screen-enter > *").first()).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Application menu" }).locator('[aria-current="page"]'),
    ).toHaveAttribute("aria-label", label);
    const widths = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
    }));
    const overflowers = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .slice(0, 8)
        .map((element) => ({
          tag: element.tagName,
          className: element.className,
          clientWidth: element.clientWidth,
          scrollWidth: element.scrollWidth,
          left: Math.round(element.getBoundingClientRect().left),
          right: Math.round(element.getBoundingClientRect().right),
          text: element.innerText.slice(0, 60),
        })),
    );
    expect(
      widths.page,
      `${label} should not widen the page beyond ${widths.viewport}px; overflowing elements: ${JSON.stringify(overflowers)}`,
    ).toBeLessThanOrEqual(widths.viewport);
  }
});

test("overview uses the available desktop width and offers immediate actions", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await mockPayrollBackend(page, "admin");
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });

  await expect(page.getByRole("heading", { name: "Immediate actions" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("Active employees", { exact: true })).toBeVisible();
  await expect(page.getByText("Attendance today", { exact: true })).toBeVisible();
  const contentWidth = await page
    .locator(".workstation-content")
    .evaluate((element) => element.getBoundingClientRect().width);
  expect(contentWidth).toBeGreaterThan(1600);

  await page.getByRole("button", { name: "Record today’s attendance" }).click();
  await expect(page.getByRole("heading", { name: "Active projects" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Monthly entry", exact: true })).toBeVisible();
});

test("admin can generate, submit, and approve a site payroll batch", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  const month = new Date().toISOString().slice(0, 7);
  backend.state.timesheets.push({
    id: randomUUID(),
    employee_id: 1,
    site: "North Campus",
    project_id: northCampusId,
    foreman: "Samir Foreman",
    foreman_user_id: foremanUserId,
    work_date: `${month}-05`,
    status: "PRESENT",
    in_time: "06:00",
    out_time: "14:00",
    break_hours: 0,
    overtime_hours: 0,
    regular_hours: 8,
    total_hours: 8,
    remarks: null,
    created_at: timestamp,
  });
  backend.state.employee_salary_history.splice(0);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Monthly Payroll", false);
  await expect(page.getByRole("button", { name: "New payroll batch" })).toHaveCount(0);
  await expect(page.getByLabel("Site for payroll generation")).toHaveValue("");
  await expect(
    page.getByLabel("Site for payroll generation").getByRole("option", { name: "East Yard" }),
  ).toBeAttached();
  await page.getByLabel("Site for payroll generation").selectOption("North Campus");
  await page.getByRole("button", { name: "Generate Batch from Timesheets" }).click();
  const dialog = page.getByRole("dialog");
  const row = dialog.locator("tbody tr").first();
  await expect(row.locator('input[type="number"]').nth(1)).toHaveValue("3");
  await row.locator('input[type="number"]').first().fill("160");
  await dialog.getByRole("button", { name: "Save batch" }).click();

  const batchCard = page.locator(".mobile-batch-card").filter({ hasText: "North Campus" });
  await expect(batchCard).toBeVisible();
  expect(backend.state.payroll_batches).toHaveLength(1);
  expect(backend.state.payroll_lines).toHaveLength(1);
  expect(backend.state.payroll_batches[0]?.["project_id"]).toBe(
    "00000000-0000-4000-8000-000000000010",
  );
  expect(backend.state.payroll_lines[0]?.["foreman_user_id"]).toBe(
    "00000000-0000-4000-8000-000000000002",
  );

  await page.getByRole("button", { name: "Submit review" }).click();
  await expect.poll(() => backend.state.payroll_batches[0]?.["status"]).toBe("REVIEW");
  await expect(batchCard).toContainText("REVIEW");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(batchCard).toContainText("APPROVED");
  expect(backend.state.payroll_batches[0]?.["status"]).toBe("APPROVED");
  expect(backend.reads.get("payroll_batches")).toBe(1);
});

test("admin can preview payroll for one site and manually enter adv deduction", async ({
  page,
}) => {
  const backend = await mockPayrollBackend(page, "admin");
  const month = new Date().toISOString().slice(0, 7);
  backend.state.employees.push({
    id: 2,
    name: "Bilal Noor",
    trade: "HELPER",
    id_number: "E-002",
    hourly_rate: 4,
    default_food_deduction: 0,
    status: "Active",
    created_at: timestamp,
  });
  backend.state.employee_salary_history.push({
    id: randomUUID(),
    employee_id: 2,
    hourly_rate: 4,
    effective_on: `${month}-01`,
    created_at: timestamp,
  });
  backend.state.timesheets.push(
    {
      id: randomUUID(),
      employee_id: 1,
      site: "North Campus",
      project_id: northCampusId,
      foreman: "Samir Foreman",
      foreman_user_id: foremanUserId,
      work_date: `${month}-01`,
      status: "PRESENT",
      regular_hours: 8,
      overtime_hours: 0,
    },
    {
      id: randomUUID(),
      employee_id: 2,
      site: "East Yard",
      project_id: "00000000-0000-4000-8000-000000000011",
      foreman: "",
      foreman_user_id: null,
      work_date: `${month}-01`,
      status: "PRESENT",
      regular_hours: 8,
      overtime_hours: 0,
    },
  );

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Monthly Payroll", false);
  await page.getByLabel("Site for payroll generation").selectOption("North Campus");
  await page.getByRole("button", { name: "Preview Payroll" }).click();

  const preview = page.getByText("Payroll preview").locator("..").locator("..").locator("..");
  await expect(preview).toContainText("North Campus");
  await expect(preview).toContainText("Asha Khan");
  await expect(preview).not.toContainText("Bilal Noor");
  for (const column of [
    "Base",
    "OT",
    "Food deduction",
    "Allowances",
    "Net pay",
    "Days worked",
    "Site",
  ]) {
    await expect(preview.getByRole("columnheader", { name: column })).toBeVisible();
  }
  await expect(preview).toContainText("1");
  await preview.getByRole("button", { name: "Generate payroll" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Payroll project")).toHaveValue(northCampusId);
  const employeeRow = dialog.locator("tbody tr").first();
  await expect(employeeRow.locator('input[type="number"]').nth(3)).toHaveValue("");
  await expect(dialog.getByRole("columnheader", { name: "Adv deduction" })).toBeVisible();
});

test("employee creation rejects duplicate IDs and applies the configured food default", async ({
  page,
}) => {
  const backend = await mockPayrollBackend(page, "admin");
  backend.state.payroll_settings[0]!["default_food_deduction"] = 5;
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Employees", false);
  await page.getByText("New employee", { exact: true }).click();

  const modal = page.locator(".mobile-sheet");
  await modal.getByLabel("Full name").fill("Duplicate Worker");
  await modal.getByLabel("ID number").fill("e-001");
  await modal.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Employee ID already exists");
  expect(backend.state.employees).toHaveLength(1);

  await page.getByRole("alertdialog").getByRole("button", { name: "Close" }).click();
  await modal.getByLabel("ID number").fill("E-003");
  await modal.getByRole("checkbox", { name: "Food deduction" }).check();
  await expect(modal.getByRole("spinbutton", { name: /Food deduction/ })).toHaveValue("5");
  await modal.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("cell", { name: "Duplicate Worker", exact: true })).toBeVisible();
  expect(backend.state.employees).toHaveLength(2);
  expect(backend.state.employees[1]?.["default_food_deduction"]).toBe(5);
});

test("authorized admin gets the private delete page and full admin access", async ({ page }) => {
  await mockPayrollBackend(page, "admin", false, "iqbalussain@gmail.com");
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });

  await expect(page.getByRole("button", { name: "Delete records" })).toBeVisible();
  for (const label of ["Overview", "Employees", "Monthly Payroll", "Managing", "Diagnostics"]) {
    await expect(page.getByRole("button", { name: label })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Add passkey" })).toBeVisible();
  await openTab(page, "Employees", false);
  await expect(page.getByRole("button", { name: "New employee" })).toBeVisible();
  await openTab(page, "Delete records", false);
  await expect(page.getByRole("heading", { name: "Delete records" })).toBeVisible();
});

test("salary slip selection persists when filtering employees", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  const month = new Date().toISOString().slice(0, 7);
  backend.state.employees.push({
    id: 2,
    name: "Bilal Noor",
    trade: "HELPER",
    id_number: "E-002",
    hourly_rate: 3,
    status: "Active",
    created_at: timestamp,
  });
  const batchId = randomUUID();
  backend.state.payroll_batches.push({
    id: batchId,
    month,
    site: "North Campus",
    project_id: "00000000-0000-4000-8000-000000000010",
    foreman_user_id: "00000000-0000-4000-8000-000000000002",
    foreman: "Samir",
    status: "DRAFT",
  });
  backend.state.payroll_lines.push(
    {
      id: randomUUID(),
      batch_id: batchId,
      month,
      employee_id: 1,
      hours: 100,
      rate: 3,
      net_salary: 300,
      paid: 0,
    },
    {
      id: randomUUID(),
      batch_id: batchId,
      month,
      employee_id: 2,
      hours: 100,
      rate: 3,
      net_salary: 300,
      paid: 0,
    },
  );

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Salary Slips", false);

  const search = page.getByPlaceholder("Search employee…");
  await search.fill("Asha");
  await page.getByRole("row").filter({ hasText: "Asha Khan" }).click();
  await search.fill("Bilal");
  await page.getByRole("row").filter({ hasText: "Bilal Noor" }).click();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /Download 2 slips/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^Salary Slips - .*\.zip$/);
});

test("payroll save errors include the database message", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin", true);
  const month = new Date().toISOString().slice(0, 7);
  backend.state.timesheets.push({
    id: randomUUID(),
    employee_id: 1,
    site: "North Campus",
    project_id: northCampusId,
    foreman: "Samir Foreman",
    foreman_user_id: foremanUserId,
    work_date: `${month}-05`,
    status: "PRESENT",
    regular_hours: 8,
    overtime_hours: 0,
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Monthly Payroll", false);
  await expect(page.getByRole("button", { name: "Delete records" })).toHaveCount(0);
  await page.getByLabel("Site for payroll generation").selectOption("North Campus");
  await page.getByRole("button", { name: "Generate Batch from Timesheets" }).click();

  const dialog = page.getByRole("dialog");
  await dialog.locator("tbody tr").first().locator('input[type="number"]').first().fill("160");
  await dialog.getByRole("button", { name: "Save batch" }).click();

  await expect(dialog.getByText("Payroll line violates a database constraint.")).toBeVisible();
});

test("legacy cost allocations appear for August and September", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  backend.state.payroll_site_allocations.push(
    {
      id: randomUUID(),
      payroll_line_id: randomUUID(),
      employee_id: 1,
      month: "2026-08",
      site: "North Campus",
      foreman: "Samir",
      regular_hours: 100,
      overtime_hours: 0,
      allocated_regular_pay: 300,
      allocated_overtime_pay: 0,
      allocated_allowances: 0,
      allocated_gross_cost: 300,
      allocation_basis: "LEGACY_ESTIMATED",
      calculation_version: null,
      created_at: timestamp,
    },
    {
      id: randomUUID(),
      payroll_line_id: randomUUID(),
      employee_id: 1,
      month: "2026-09",
      site: "Remote Site",
      foreman: "Samir",
      regular_hours: 100,
      overtime_hours: 0,
      allocated_regular_pay: 300,
      allocated_overtime_pay: 0,
      allocated_allowances: 0,
      allocated_gross_cost: 300,
      allocation_basis: "LEGACY_ESTIMATED",
      calculation_version: null,
      created_at: timestamp,
    },
  );
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Cost Allocation", false);

  const monthFilter = page.getByLabel("Payroll month");
  await monthFilter.fill("2026-08");
  await expect(page.getByRole("cell", { name: "North Campus" })).toBeVisible();
  await monthFilter.fill("2026-09");
  await expect(page.getByRole("cell", { name: "Remote Site" })).toBeVisible();
});

test("project editing offers active and completed statuses", async ({ page }) => {
  await mockPayrollBackend(page, "admin");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Managing", false);

  await page.getByRole("button", { name: "Edit North Campus" }).click();
  const status = page.getByLabel("Project status");
  await expect(status).toHaveValue("active");
  await status.selectOption("completed");
  await expect(status).toHaveValue("completed");
  await expect(status.locator("option")).toHaveText(["Active", "Completed"]);
});

test("admin can create an unassigned foreman account and later choose a completed project", async ({
  page,
}) => {
  const backend = await mockPayrollBackend(page, "admin");
  backend.state.projects[1]!.active = false;
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Managing", false);

  await page.getByRole("combobox", { name: "Role" }).selectOption("foreman");
  await page.getByLabel("Full name").fill("New Foreman");
  await page.getByLabel("Email address").fill("new-foreman@example.test");
  await page.getByLabel("Password (optional)").fill("SecurePass123");
  const assignedProject = page.getByLabel("Assigned project (optional)");
  await expect(assignedProject.locator("option")).toHaveText([
    "Choose project",
    "East Yard (completed)",
  ]);
  await expect(assignedProject).not.toHaveAttribute("required", "");
  await expect(page.getByRole("button", { name: "Create user" })).toBeEnabled();
  await assignedProject.selectOption("00000000-0000-4000-8000-000000000011");
  await expect(page.getByRole("button", { name: "Create user" })).toBeEnabled();

  await page.getByLabel("Filter projects by status").selectOption("completed");
  await expect(page.getByRole("cell", { name: "East Yard", exact: true })).toBeVisible();
});

for (const mobile of [false, true]) {
  test(`partially paid payroll preserves paid staff and saves unpaid staff (${mobile ? "mobile" : "desktop"})`, async ({ page }, testInfo) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1280, height: 1800 });
    const backend = await mockPayrollBackend(page, "admin");
    const month = new Date().toISOString().slice(0, 7);
    const batchId = randomUUID();
    const paidId = randomUUID();
    const unpaidId = randomUUID();
    backend.state.employees.push({ id: 2, name: "Unpaid Coworker", trade: "HELPER", id_number: "E-002", hourly_rate: 3, default_food_deduction: 0, status: "Active", created_at: timestamp });
    backend.state.payroll_batches.push({ id: batchId, month, site: "North Campus", project_id: northCampusId, foreman: "Samir", foreman_user_id: foremanUserId, status: "DRAFT", paid_at: null, paid_by: null, created_at: timestamp });
    const values = { batch_id: batchId, month, foreman: "Samir", hours: 80, rate: 3, food_deduction: 0, prev_advance: 0, new_advance: 0, other_deduction: 0, net_salary: 240, created_at: timestamp };
    backend.state.payroll_lines.push({ ...values, id: paidId, employee_id: 1, paid: 163.05 }, { ...values, id: unpaidId, employee_id: 2, paid: 0 });
    const protectedBefore = JSON.stringify(backend.state.payroll_lines[0]);
    const writtenIds: string[] = [];
    // Isolated browser contract test: the real authenticated server boundary is covered by unit guards.
    await page.route("**/src/lib/payroll-lines.functions.ts*", route => route.fulfill({ contentType: "application/javascript", body: `
      import { db } from '/src/integrations/supabase/external-client.ts';
      export async function savePayrollLines({data}) {
        const {data: rows, error} = await db.from('payroll_lines').upsert(data.rows, {onConflict:'id'}).select('*');
        if(error) throw new Error(error.message);
        return {rows};
      }
    ` }));
    for (const table of ["payroll_batches", "payroll_lines"] as const) {
      await page.route(`${supabaseUrl}/rest/v1/${table}?*`, async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === "GET") {
          let rows = [...backend.state[table]];
          for (const field of ["id", "batch_id"] as const) {
            const value = url.searchParams.get(field);
            if (value?.startsWith("eq.")) rows = rows.filter(row => String(row[field]) === value.slice(3));
          }
          await route.fulfill({ json: request.headers()["accept"]?.includes("vnd.pgrst.object") ? rows[0] : rows });
        } else if (table === "payroll_lines" && request.method() === "POST") {
          const rows = request.postDataJSON() as Array<Record<string, unknown>>;
          for (const row of rows) {
            writtenIds.push(String(row["id"]));
            const existing = backend.state.payroll_lines.find(line => line["id"] === row["id"]);
            if (existing) Object.assign(existing, row);
            else backend.state.payroll_lines.push(row);
          }
          await route.fulfill({ json: rows });
        } else await route.fallback();
      });
    }
    await page.goto("/");
    await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
    await openTab(page, "Monthly Payroll", mobile);
    const card = page.locator(".mobile-batch-card").filter({ hasText: "North Campus" });
    await expect(card.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Payroll project")).toBeDisabled();
    const paidRow = mobile ? dialog.locator("fieldset").filter({ hasText: "E-001" }) : dialog.getByRole("row").filter({ hasText: "E-001" });
    const unpaidRow = mobile ? dialog.locator("fieldset").filter({ hasText: "E-002" }) : dialog.getByRole("row").filter({ hasText: "E-002" });
    await expect(paidRow.locator('input[type="number"]').first()).toBeDisabled();
    await expect(paidRow.getByTitle("Remove line")).toHaveCount(0);
    await unpaidRow.locator('input[type="number"]').first().fill("90");
    await dialog.screenshot({ path: testInfo.outputPath("partial-payment-editor.png") });
    await dialog.getByRole("button", { name: "Save batch" }).click();
    await expect(dialog).toBeHidden();
    expect(backend.state.payroll_lines.find(row => row["id"] === unpaidId)?.["hours"]).toBe(90);
    expect(backend.state.payroll_lines.find(row => row["id"] === unpaidId)?.["net_salary"]).toBe(270);
    expect(JSON.stringify(backend.state.payroll_lines.find(row => row["id"] === paidId))).toBe(protectedBefore);
    expect(writtenIds).toEqual([unpaidId]);
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(unpaidRow.locator('input[type="number"]').first()).toHaveValue("90");
    await unpaidRow.locator('input[type="number"]').last().fill("50");
    await dialog.getByRole("button", { name: "Save batch" }).click();
    await expect(dialog).toBeHidden();
    expect(backend.state.payroll_lines.find(row => row["id"] === unpaidId)?.["paid"]).toBe(50);
    expect(JSON.stringify(backend.state.payroll_lines.find(row => row["id"] === paidId))).toBe(protectedBefore);
    await expect(card.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await card.getByRole("button", { name: "Submit review", exact: true }).click();
    await expect(card.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    expect(backend.state.payroll_batches.find(row => row["id"] === batchId)?.["status"]).toBe("REVIEW");
    await expect(card.getByRole("button", { name: "Return to draft", exact: true })).toHaveCount(0);
    await card.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(card.getByRole("button", { name: "Mark paid", exact: true })).toBeVisible();
    expect(backend.state.payroll_batches.find(row => row["id"] === batchId)?.["status"]).toBe("APPROVED");
    await card.getByRole("button", { name: "Mark paid", exact: true }).click();
    await expect.poll(() => backend.state.payroll_batches.find(row => row["id"] === batchId)?.["status"]).toBe("PAID");
    expect(JSON.stringify(backend.state.payroll_lines.find(row => row["id"] === paidId))).toBe(protectedBefore);
    expect(writtenIds).toEqual([unpaidId, unpaidId]);
    await card.screenshot({ path: testInfo.outputPath("partial-payment-approved.png") });
  });
}

test("admin can open a finalized payroll batch for editing", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  const month = new Date().toISOString().slice(0, 7);
  backend.state.payroll_batches.push({
    id: "approved-1",
    month,
    site: "North Campus",
    project_id: "00000000-0000-4000-8000-000000000010",
    foreman_user_id: "00000000-0000-4000-8000-000000000002",
    foreman: "Samir",
    status: "APPROVED",
    approved_by: userId,
    approved_at: timestamp,
    locked_by: null,
    locked_at: null,
    paid_by: null,
    paid_at: null,
    created_at: timestamp,
  });
  backend.state.payroll_lines.push({
    id: "line-1",
    batch_id: "approved-1",
    employee_id: 1,
    month,
    foreman: "Samir",
    hours: 160,
    rate: 3,
    food_deduction: 0,
    prev_advance: 0,
    new_advance: 0,
    other_deduction: 0,
    net_salary: 480,
    paid: 0,
    created_at: timestamp,
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Monthly Payroll", false);

  const batchCard = page.locator(".mobile-batch-card").filter({ hasText: "North Campus" });
  await expect(batchCard.getByRole("button", { name: "Edit" })).toBeVisible();
  await batchCard.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Edit payroll batch")).toBeVisible();
  await dialog.getByLabel("Payroll project").selectOption("00000000-0000-4000-8000-000000000011");
  await dialog.getByRole("button", { name: "Save batch" }).click();
  await expect(page.locator(".mobile-batch-card").filter({ hasText: "East Yard" })).toBeVisible();
  expect(backend.state.payroll_batches[0]?.["status"]).toBe("APPROVED");
  expect(backend.state.payroll_batches[0]?.["project_id"]).toBe(
    "00000000-0000-4000-8000-000000000011",
  );
  expect(backend.state.payroll_batches[0]?.["site"]).toBe("East Yard");
});

test("daily timesheet date changes keep the editor open and load the same batch", async ({
  page,
}) => {
  const backend = await mockPayrollBackend(page, "admin");
  backend.state.employee_site_assignments.push({
    employee_id: 1,
    site: "North Campus",
    foreman: "Samir Foreman",
    project_id: northCampusId,
    foreman_user_id: foremanUserId,
    effective_from: "2020-01-01",
    effective_to: null,
  });
  const current = new Date();
  const formatDate = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const sourceDate = formatDate(current);
  current.setDate(current.getDate() + 1);
  const nextDate = formatDate(current);
  const attendanceFor = (work_date: string) => ({
    id: randomUUID(),
    employee_id: 1,
    site: "North Campus",
    foreman: "Samir",
    work_date,
    status: "PRESENT",
    in_time: "08:00:00",
    out_time: "17:00:00",
    break_hours: 1,
    total_hours: 8,
    regular_hours: 8,
    overtime_hours: 0,
    remarks: null,
    created_at: timestamp,
  });
  backend.state.timesheets.push(attendanceFor(sourceDate), attendanceFor(nextDate));
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Daily Timesheets", false);
  await page.getByRole("button", { name: /North Campus/ }).click();
  await expect(page.getByRole("dialog", { name: "Daily timesheet editor" })).toBeVisible();
  await expect(page.getByLabel("Attendance date")).toHaveValue(sourceDate);
  await page.getByLabel("Attendance date").fill(nextDate);

  await expect(page.getByLabel("Attendance date")).toHaveValue(nextDate);
  await expect(page.getByRole("dialog", { name: "Daily timesheet editor" })).toBeVisible();
  await expect(page.getByLabel("Site / project")).toHaveValue(northCampusId);
  await expect(page.getByLabel("Foreman")).toHaveValue(foremanUserId);
});

for (const transferDay of [1, 16]) {
  test(`monthly deployment overrides old attendance from day ${transferDay}`, async ({ page }) => {
    const backend = await mockPayrollBackend(page, "admin");
    const month = new Date().toISOString().slice(0, 7);
    const eastId = "00000000-0000-4000-8000-000000000011";
    const oldDay = {
      id: randomUUID(), employee_id: 1, work_date: `${month}-02`,
      site: "North Campus", project_id: northCampusId,
      foreman: "Samir Foreman", foreman_user_id: foremanUserId,
      status: "PRESENT", in_time: "08:00", out_time: "16:00",
      total_hours: 8, regular_hours: 8, overtime_hours: 0, break_hours: 0,
      created_at: timestamp,
    };
    backend.state.timesheets.push(oldDay);
    backend.state.employee_site_assignments.push(
      { employee_id: 1, site: "North Campus", project_id: northCampusId,
        foreman: "Samir Foreman", foreman_user_id: foremanUserId,
        effective_from: "2020-01-01", effective_to: `${month}-${String(transferDay - 1 || 1).padStart(2, "0")}` },
      { employee_id: 1, site: "East Yard", project_id: eastId,
        foreman: "", foreman_user_id: null,
        effective_from: `${month}-${String(transferDay).padStart(2, "0")}`, effective_to: null },
    );
    // The previous-month lookup returns an old site, just as the real API does.
    await page.route(`${supabaseUrl}/rest/v1/timesheets**`, async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() === "GET" && url.searchParams.has("employee_id") && url.searchParams.has("limit")) {
        await route.fulfill({ json: { ...oldDay, work_date: "2020-01-01" } });
      } else await route.fallback();
    });
    await page.setViewportSize({ width: 1280, height: 1800 });
    await page.goto("/");
    await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
    await openTab(page, "Daily Timesheets", false);
    await page.getByRole("button", { name: "Monthly entry", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Search employee").fill("Asha");
    await dialog.getByRole("button", { name: /Asha Khan/ }).click();
    await expect(dialog.getByLabel("Day 2 site", { exact: true })).toHaveValue(northCampusId);
    if (transferDay === 16) {
      await expect(dialog.getByLabel("Day 10 site", { exact: true })).toHaveValue(northCampusId);
      await expect(dialog.getByLabel("Day 15 site", { exact: true })).toHaveValue(northCampusId);
    }
    await expect(dialog.getByLabel("Day 20 site", { exact: true })).toHaveValue(eastId);
    await expect(dialog.getByLabel("Day 20 foreman", { exact: true })).toHaveValue("");
    await dialog.getByLabel("Day 20 status", { exact: true }).selectOption("PRESENT");
    await dialog.getByLabel("Day 20 foreman", { exact: true }).selectOption(foremanUserId);
    await dialog.getByRole("button", { name: "Save Individual Attendance" }).click();
    await expect(dialog).toBeHidden();
    expect(backend.state.timesheets.find((row) => row["work_date"] === `${month}-20`)?.["project_id"]).toBe(eastId);
    expect(oldDay.project_id).toBe(northCampusId);
    await page.getByRole("button", { name: "Monthly entry", exact: true }).click();
    await dialog.getByLabel("Search employee").fill("Asha");
    await dialog.getByRole("button", { name: /Asha Khan/ }).click();
    await expect(dialog.getByLabel("Day 20 site", { exact: true })).toHaveValue(eastId);
    await expect(dialog.getByLabel("Day 20 foreman", { exact: true })).toHaveValue(foremanUserId);
    await dialog.getByLabel("Day 20 site", { exact: true }).screenshot({ path: `/tmp/browser/monitoring-tests/transfer-${transferDay}.png` });
  });
}

for (const scenario of [
  { prior: 10, profile: 0 },
  { prior: 0, profile: 5 },
  { prior: null, profile: 0 },
  { prior: null, profile: 5 },
]) {
  test(`generated food deduction prior ${scenario.prior} profile ${scenario.profile}`, async ({ page }) => {
    const backend = await mockPayrollBackend(page, "admin");
    const now = new Date();
    const month = now.toISOString().slice(0, 7);
    const expectedFood = scenario.profile > 0
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate()
      : 0;
    const priorMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7);
    const batchId = randomUUID();
    const employee = backend.state.employees[0];
    if (!employee) throw new Error("Missing test employee");
    employee["default_food_deduction"] = scenario.profile;
    backend.state.payroll_settings[0] = { singleton: true, default_food_deduction: 7 };
    backend.state.employee_salary_history.splice(0);
    if (scenario.prior !== null) {
      backend.state.payroll_batches.push({ id: batchId, month: priorMonth, site: "North Campus", status: "APPROVED", created_at: timestamp });
      backend.state.payroll_lines.push({ id: randomUUID(), batch_id: batchId, month: priorMonth, employee_id: 1,
        hours: 8, rate: 3, food_deduction: scenario.prior, prev_advance: 0, new_advance: 0,
        other_deduction: 0, net_salary: 24 - scenario.prior, paid: 0 });
    }
    backend.state.timesheets.push({ id: randomUUID(), employee_id: 1, work_date: `${month}-05`,
      site: "North Campus", project_id: northCampusId, foreman: "Samir Foreman", foreman_user_id: foremanUserId,
      status: "PRESENT", regular_hours: 160, overtime_hours: 0, total_hours: 160 });
    backend.state.employee_site_assignments.push({
      employee_id: 1,
      site: "North Campus",
      effective_from: `${month}-01`,
      effective_to: null,
    });
    await page.setViewportSize({ width: 1280, height: 1800 });
    await page.goto("/");
    await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
    await openTab(page, "Monthly Payroll", false);
    await page.getByRole("button", { name: "Generate Batch from Timesheets" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator('tbody tr input[type="number"]').nth(2)).toHaveValue(String(expectedFood));
    await dialog.getByRole("button", { name: "Save batch" }).click();
    await expect(dialog).toBeHidden();
    const saved = backend.state.payroll_lines.find((line) => line["batch_id"] !== batchId);
    expect(saved?.["food_deduction"]).toBe(expectedFood);
    expect(saved?.["net_pay"]).toBe(480 - expectedFood);
  });
}

test("monthly attendance entry saves only days with a selected status", async ({
  page,
}, testInfo) => {
  const backend = await mockPayrollBackend(page, "admin");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Daily Timesheets", false);
  await page.getByRole("button", { name: "Monthly entry", exact: true }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Monthly attendance entry")).toBeVisible();
  await dialog.getByLabel("Search employee").fill("Asha");
  await dialog.getByRole("button", { name: /Asha Khan/ }).click();
  await dialog.getByLabel("Day 1 status").selectOption("PRESENT");
  await dialog.getByLabel("Day 1 site").selectOption(northCampusId);
  await dialog.getByLabel("Day 1 foreman").selectOption(foremanUserId);
  await dialog.getByLabel("Day 2 status").selectOption("ABSENT");
  await dialog.getByLabel("Day 2 site").selectOption(northCampusId);
  await dialog.getByLabel("Day 2 foreman").selectOption(foremanUserId);
  await dialog.getByRole("button", { name: "Save Individual Attendance" }).click();

  await expect(dialog).toBeHidden();
  expect(backend.state.timesheets).toHaveLength(2);
  expect(backend.state.timesheets[0]?.["status"]).toBe("PRESENT");
  expect(backend.state.timesheets[0]?.["site"]).toBe("North Campus");
  expect(backend.state.timesheets[0]?.["project_id"]).toBe(northCampusId);
  expect(backend.state.timesheets[0]?.["foreman_user_id"]).toBe(foremanUserId);
  expect(backend.state.timesheets[0]?.["work_date"]).toMatch(/-\d{2}$/);
  expect(backend.state.timesheets[0]?.["in_time"]).toBe("06:00");
  expect(backend.state.timesheets[0]?.["out_time"]).toBe("14:00");
  expect(backend.state.timesheets[0]?.["break_hours"]).toBe(0);
  expect(backend.state.timesheets[0]).not.toHaveProperty("total_hours");
  expect(backend.state.timesheets[0]).not.toHaveProperty("regular_hours");
  expect(backend.state.timesheets[1]?.["status"]).toBe("ABSENT");
  expect(backend.state.timesheets[1]?.["in_time"]).toBeNull();
  expect(backend.state.timesheets[1]?.["out_time"]).toBeNull();
  expect(backend.state.timesheets[1]?.["break_hours"]).toBe(0);
  expect(backend.state.timesheets[1]?.["overtime_hours"]).toBe(0);
  await page.getByRole("button", { name: "Monthly entry", exact: true }).click();
  await dialog.getByLabel("Search employee").fill("Asha");
  await dialog.getByRole("button", { name: /Asha Khan/ }).click();
  await expect(dialog.getByLabel("Day 1 status")).toHaveValue("PRESENT");
  await expect(dialog.getByLabel("Day 2 status")).toHaveValue("ABSENT");
  await dialog.getByRole("checkbox", { name: "In time", exact: true }).check();
  await expect(dialog.getByLabel("Day 1 in time", { exact: true })).toHaveValue("06:00");
  await page.screenshot({ path: testInfo.outputPath("saved-attendance.png") });
});

for (const code of ["23514", "42501", "23503", "23505"]) {
  test(`individual attendance retains entries and allows retry after ${code}`, async ({
    page,
  }, testInfo) => {
    const backend = await mockPayrollBackend(page, "admin");
    let rejectSave = true;
    await page.route(`${supabaseUrl}/rest/v1/timesheets**`, async (route) => {
      if (route.request().method() !== "POST" || !rejectSave) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 400,
        json: {
          code,
          message: "Attendance could not be accepted.",
          details: "The selected attendance date requires review.",
          hint: "Check the selected record.",
        },
      });
    });
    await page.goto("/");
    await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
    await openTab(page, "Daily Timesheets", false);
    await page.getByRole("button", { name: "Monthly entry", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Search employee").fill("Asha");
    await dialog.getByRole("button", { name: /Asha Khan/ }).click();
    await dialog.getByLabel("Day 1 status").selectOption("PRESENT");
    await dialog.getByLabel("Day 1 site").selectOption(northCampusId);
    await dialog.getByLabel("Day 1 foreman").selectOption(foremanUserId);
    await dialog.getByRole("button", { name: "Save Individual Attendance" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByText("Error details", { exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath(`attendance-error-${code}.png`) });
    expect(backend.state.timesheets).toHaveLength(0);
    await expect(dialog.getByLabel("Day 1 status")).toHaveValue("PRESENT");
    await expect(dialog.getByLabel("Day 1 site")).toHaveValue(northCampusId);
    rejectSave = false;
    await dialog.getByRole("button", { name: "Save Individual Attendance" }).click();
    await expect(dialog).toBeHidden();
    expect(backend.state.timesheets).toHaveLength(1);
    expect(backend.state.timesheets[0]?.["employee_id"]).toBe(1);
    expect(backend.state.timesheets[0]?.["status"]).toBe("PRESENT");
  });
}

test("attendance batches can save direct total hours without shift columns", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Daily Timesheets", false);
  await page.getByRole("button", { name: /North Campus/ }).click();
  await page.getByLabel("Site / project").selectOption(northCampusId);
  await page.getByLabel("Foreman").selectOption(foremanUserId);
  await page.getByRole("button", { name: /Select employees/ }).click();
  await page.locator(".absolute.z-30").getByText("Asha Khan", { exact: true }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("checkbox", { name: "In time", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Out time", exact: true }).uncheck();
  await page.getByRole("checkbox", { name: "Break", exact: true }).uncheck();
  await page.getByLabel("Asha Khan total hours").fill("8.5");
  await page.getByRole("button", { name: "Save Changes" }).first().click();

  await expect.poll(() => backend.state.timesheets.length).toBe(1);
  expect(backend.state.timesheets[0]?.["status"]).toBe("PRESENT");
  expect(backend.state.timesheets[0]?.["project_id"]).toBe(northCampusId);
  expect(backend.state.timesheets[0]?.["foreman_user_id"]).toBe(foremanUserId);
  expect(backend.state.timesheets[0]?.["in_time"]).toBe("06:00");
  expect(backend.state.timesheets[0]?.["out_time"]).toBe("14:30");
  expect(backend.state.timesheets[0]?.["break_hours"]).toBe(0);
  expect(backend.state.timesheets[0]?.["overtime_hours"]).toBe(0);
});

test("foreman records attendance from an assigned project card", async ({ page }, testInfo) => {
  const backend = await mockPayrollBackend(page, "foreman");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await expect(page.getByText("Your assigned projects")).toBeVisible();
  await page.getByRole("button", { name: /North Campus/ }).click();
  await expect(page.getByLabel("Asha Khan status")).toBeVisible();
  await expect(page.getByLabel("Asha Khan clock-in time", { exact: true })).toHaveValue("06:00");
  await expect(page.getByLabel("Bulk in time", { exact: true })).toHaveValue("06:00");
  await page.getByRole("button", { name: /Day 06:00/ }).click();
  await page.getByRole("button", { name: "Apply to selected" }).click();
  await expect(page.getByLabel("Asha Khan clock-in time", { exact: true })).toHaveValue("06:00");
  await page.screenshot({ path: testInfo.outputPath("six-am-bulk-shift.png") });
  await page.getByLabel("Asha Khan status").selectOption("ABSENT");
  await page.getByRole("button", { name: "Save Changes" }).click();

  expect(backend.state.timesheets).toHaveLength(1);
  expect(backend.state.timesheets[0]?.["employee_id"]).toBe(1);
  expect(backend.state.timesheets[0]?.["project_id"]).toBe(northCampusId);
  expect(backend.state.timesheets[0]?.["foreman_user_id"]).toBe(foremanUserId);
  expect(backend.state.timesheets[0]?.["status"]).toBe("ABSENT");
});

test("monthly attendance preserves a saved 8 AM check-in", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  backend.state.timesheets.push({
    id: randomUUID(),
    employee_id: 1,
    work_date: `${month}-01`,
    site: "North Campus",
    project_id: northCampusId,
    foreman: "Samir Foreman",
    foreman_user_id: foremanUserId,
    status: "PRESENT",
    in_time: "08:00:00",
    out_time: "17:00:00",
    total_hours: 8,
    break_hours: 1,
    overtime_hours: 0,
    remarks: null,
    created_at: timestamp,
  });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Daily Timesheets", false);
  await page.getByRole("button", { name: "Monthly entry", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Search employee").fill("Asha");
  await dialog.getByRole("button", { name: /Asha Khan/ }).click();
  await dialog.getByRole("checkbox", { name: "In time", exact: true }).check();
  await expect(dialog.getByLabel("Day 1 in time", { exact: true })).toHaveValue("08:00");
  await dialog.getByLabel("Day 2 status").selectOption("PRESENT");
  await expect(dialog.getByLabel("Day 2 in time", { exact: true })).toHaveValue("06:00");
  expect(backend.state.timesheets[0]?.["in_time"]).toBe("08:00:00");
});

test("daily timesheet switches between table and mobile employee cards", async ({ page }) => {
  await mockPayrollBackend(page, "admin");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Daily Timesheets", false);
  await page.getByRole("button", { name: /North Campus/ }).click();
  await page.getByLabel("Site / project").selectOption(northCampusId);
  await page.getByLabel("Foreman").selectOption(foremanUserId);
  await page.getByRole("button", { name: /Select employees/ }).click();
  await page.locator(".absolute.z-30").getByText("Asha Khan", { exact: true }).click();
  await page.getByRole("button", { name: "Done" }).click();

  const table = page.locator(".attendance-table-scroll");
  await expect(table).toBeVisible();
  await expect(page.getByLabel("Asha Khan status")).toHaveCount(1);

  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(table).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(table).toHaveCount(0);
  await expect(page.getByLabel("Asha Khan status")).toBeVisible();
  await expect(page.getByLabel("Asha Khan clock-in time")).toBeVisible();
  const employeeName = page
    .getByLabel("Asha Khan status")
    .locator("xpath=ancestor::article")
    .locator("p")
    .first();
  await expect(employeeName).toHaveText("Asha Khan");
  await expect(employeeName).not.toHaveCSS("text-overflow", "ellipsis");
  await expect(page.getByRole("button", { name: "Apply to selected" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Changes" }).first()).toBeVisible();
  const dialogBounds = await page
    .getByRole("dialog", { name: "Daily timesheet editor" })
    .evaluate((dialog) => {
      const { x, y, width, height } = dialog.getBoundingClientRect();
      return { x, y, width, height };
    });
  expect(dialogBounds).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth);
  const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(documentWidth).toBeLessThanOrEqual(viewportWidth);
});

test("attendance report shows daily hours and hover details in the site matrix", async ({
  page,
}) => {
  const backend = await mockPayrollBackend(page, "admin");
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const date = (day: number) => `${month}-${String(day).padStart(2, "0")}`;
  const firstFriday = Array.from(
    { length: new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() },
    (_, index) => index + 1,
  ).find((day) => day > 3 && new Date(`${date(day)}T00:00:00`).getDay() === 5);

  expect(firstFriday).toBeDefined();
  backend.state.timesheets.push(
    {
      id: randomUUID(),
      employee_id: 1,
      site: "North Campus",
      foreman: "Samir",
      work_date: date(1),
      status: "PRESENT",
      in_time: "07:00:00",
      out_time: "18:30:00",
      break_hours: 1,
      total_hours: 10.5,
      regular_hours: 10.5,
      overtime_hours: 0,
      remarks: null,
      created_at: timestamp,
    },
    {
      id: randomUUID(),
      employee_id: 1,
      site: "Remote site",
      foreman: "Samir",
      work_date: date(2),
      status: "PRESENT",
      in_time: "08:00:00",
      out_time: "17:00:00",
      break_hours: 1,
      total_hours: 8,
      regular_hours: 8,
      overtime_hours: 0,
      remarks: null,
      created_at: timestamp,
    },
    {
      id: randomUUID(),
      employee_id: 1,
      site: "North Campus",
      foreman: "Samir",
      work_date: date(3),
      status: "ABSENT",
      in_time: null,
      out_time: null,
      break_hours: 0,
      total_hours: null,
      regular_hours: 0,
      overtime_hours: 0,
      remarks: null,
      created_at: timestamp,
    },
    {
      id: randomUUID(),
      employee_id: 1,
      site: "North Campus",
      foreman: "Samir",
      work_date: date(firstFriday!),
      status: "WEEKLY_OFF",
      in_time: null,
      out_time: null,
      break_hours: 0,
      total_hours: null,
      regular_hours: 0,
      overtime_hours: 0,
      remarks: null,
      created_at: timestamp,
    },
  );
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Attendance Report", false);
  await expect(page.getByRole("heading", { name: "Attendance report" })).toBeVisible();
  await page.getByRole("button", { name: "Filter by site" }).click();
  await expect(page.getByRole("combobox", { name: /^Site/ }).getByRole("option", { name: "East Yard" })).toBeAttached();
  await page.getByRole("combobox", { name: /^Site/ }).selectOption({ label: "North Campus" });

  await expect(page.getByText("10.5", { exact: true })).toBeVisible();
  await expect(page.locator('[aria-label$=": T"]')).toBeVisible();
  await expect(page.locator('[aria-label$=": A"]')).toBeVisible();
  await expect(page.locator('[aria-label$=": F"]').first()).toBeVisible();
  await page.locator('[aria-label$=": T"]').hover();
  await expect(page.getByText("Worked at: Remote site")).toBeVisible();
  await expect(page.getByText("Check-in: 08:00 · Check-out: 17:00")).toBeVisible();
  await expect(page.getByText("Break: 1.00 hrs")).toBeVisible();
});

test("Supabase Realtime updates Dexie without another table fetch", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "admin");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Application menu" })).toBeVisible();
  await openTab(page, "Employees", false);
  await expect(page.getByRole("cell", { name: "Asha Khan" })).toBeVisible();

  const updatedEmployee = { ...backend.state.employees[0], name: "Asha Realtime" };
  backend.state.employees[0] = updatedEmployee;
  backend.publishRealtime("employees", "UPDATE", updatedEmployee);
  await page.getByPlaceholder("Search by name or ID…").fill("Asha Realtime");
  await expect(page.getByRole("cell", { name: "Asha Realtime" })).toBeVisible();
  expect(backend.reads.get("employees")).toBe(1);
});

test("busy-month attendance, site roster, payroll preview and Annexure include records beyond 1,000", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 1800 });
  const backend = await mockPayrollBackend(page, "admin");
  const month = new Date().toISOString().slice(0, 7);
  backend.state.employees = Array.from({ length: 1001 }, (_, index) => ({
    id: index + 1, name: index === 1000 ? "Late Worker" : `Worker ${index + 1}`,
    trade: "Electrician", id_number: `E-${index + 1}`, hourly_rate: 3,
    default_food_deduction: 0, status: "Active", created_at: timestamp,
  }));
  backend.state.employee_site_assignments = Array.from({ length: 1001 }, (_, index) => ({
    id: `assignment-${index}`, employee_id: index + 1,
    site: index === 1000 ? "North Campus" : "East Yard",
    project_id: index === 1000 ? northCampusId : "00000000-0000-4000-8000-000000000011",
    foreman: "Samir Foreman", foreman_user_id: foremanUserId,
    effective_from: "2020-01-01", effective_to: null,
  }));
  backend.state.timesheets = [
    ...Array.from({ length: 1000 }, (_, index) => ({
      id: `other-${index}`, employee_id: index + 1, site: "East Yard",
      project_id: "00000000-0000-4000-8000-000000000011", work_date: `${month}-01`,
      regular_hours: 8, total_hours: 8, overtime_hours: 0, status: "PRESENT",
    })),
    ...Array.from({ length: 28 }, (_, index) => ({
      id: `selected-${index}`, employee_id: 1001, site: "North Campus", project_id: northCampusId,
      foreman: "Samir Foreman", foreman_user_id: foremanUserId,
      work_date: `${month}-${String(index + 1).padStart(2, "0")}`,
      regular_hours: 8, total_hours: 8, overtime_hours: 0, status: "PRESENT",
    })),
  ];
  await page.route(`${supabaseUrl}/rest/v1/projects?*`, async route => {
    if (new URL(route.request().url()).searchParams.has("name")) {
      await route.fulfill({ json: backend.state.projects[0] });
    } else {
      await route.fallback();
    }
  });
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Application menu" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => backend.reads.get("employees")).toBe(2);
  await expect.poll(() => backend.reads.get("timesheets")).toBe(2);

  await openTab(page, "Daily Timesheets", false);
  await page.getByRole("button", { name: /North Campus/ }).click();
  await expect(page.getByRole("dialog", { name: "Daily timesheet editor" }).getByText("Late Worker", { exact: true })).toBeVisible();
  await page.getByRole("dialog", { name: "Daily timesheet editor" }).screenshot({ path: testInfo.outputPath("site-roster.png") });
  await page.getByRole("button", { name: "Close", exact: true }).first().click();

  await openTab(page, "Monthly Payroll", false);
  await page.getByLabel("Site for payroll generation").selectOption("North Campus");
  await page.getByRole("button", { name: "Preview Payroll" }).click();
  const preview = page.getByRole("row", { name: /Late WorkerE-1001/ });
  await expect(preview).toBeVisible();
  await expect(preview.getByRole("cell", { name: "224.00", exact: true })).toBeVisible();
  await expect(preview.getByRole("cell", { name: "672.00", exact: true }).first()).toBeVisible();
  await preview.screenshot({ path: testInfo.outputPath("payroll-preview.png") });
  await page.getByRole("button", { name: "Close preview" }).click();

  await openTab(page, "Attendance Report", false);
  await page.getByRole("button", { name: "Filter by site" }).click();
  await page.getByRole("combobox", { name: /^Site/ }).selectOption({ label: "North Campus" });
  await expect(page.getByText("Late Worker", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("attendance-report.png") });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Annexure A (PDF)" }).click();
  const download = await downloadPromise;
  const path = testInfo.outputPath("busy-month-annexure.pdf");
  await download.saveAs(path);
  const pdf = await readFile(path, "latin1");
  expect(pdf).toContain("(Late Worker)");
  expect(pdf).toContain("(224.0 h)");
  expect(pdf).toContain("(28)");
  expect(pdf).not.toContain("(Worker 1)");
});

test("daily food preview includes absent and weekoff days at the deployed site", async ({ page }, testInfo) => {
  const backend = await mockPayrollBackend(page, "admin");
  const employee = backend.state.employees[0];
  if (!employee) throw new Error("Missing test employee");
  employee["default_food_deduction"] = 30;
  const month = new Date().toISOString().slice(0, 7);
  backend.state.employee_site_assignments.push({ id: randomUUID(), employee_id: 1, site: "North Campus", effective_from: `${month}-01`, effective_to: null });
  for (const [day, status, hours] of [["05", "PRESENT", 8], ["06", "ABSENT", 0], ["07", "WEEK_OFF", 0]] as const) {
    backend.state.timesheets.push({ id: randomUUID(), employee_id: 1, site: "North Campus", project_id: northCampusId, foreman: "Samir Foreman", foreman_user_id: foremanUserId, work_date: `${month}-${day}`, status, regular_hours: hours, overtime_hours: 0 });
  }
  await page.setViewportSize({ width: 1280, height: 1800 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Monthly Payroll", false);
  await page.getByLabel("Site for payroll generation").selectOption("North Campus");
  await page.getByRole("button", { name: "Preview Payroll", exact: true }).click();
  const row = page.getByRole("row", { name: /Asha KhanE-001/ });
  await expect(row).toBeVisible();
  const monthlyFood = new Date(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0).getDate();
  await expect(row.getByRole("cell", { name: `${monthlyFood}.00`, exact: true })).toBeVisible();
  await row.screenshot({ path: testInfo.outputPath("calendar-food-preview.png") });
});

test("HR can prepare payroll but does not get approval or deletion controls", async ({ page }) => {
  const backend = await mockPayrollBackend(page, "hr");
  const month = new Date().toISOString().slice(0, 7);
  backend.state.timesheets.push({
    id: randomUUID(),
    employee_id: 1,
    site: "North Campus",
    project_id: northCampusId,
    foreman: "Samir Foreman",
    foreman_user_id: foremanUserId,
    work_date: `${month}-05`,
    status: "PRESENT",
    regular_hours: 8,
    overtime_hours: 0,
  });
  backend.state.payroll_batches.push({
    id: "review-1",
    month: new Date().toISOString().slice(0, 7),
    site: "Review site",
    foreman: "Samir",
    status: "REVIEW",
    approved_by: null,
    approved_at: null,
    locked_by: null,
    locked_at: null,
    paid_by: null,
    paid_at: null,
    created_at: timestamp,
  });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/");
  await expect(page.getByText("Syncing payroll data…")).toBeHidden({ timeout: 20_000 });
  await openTab(page, "Monthly Payroll", false);
  await expect(page.getByRole("button", { name: "Delete records" })).toHaveCount(0);
  await page.getByLabel("Site for payroll generation").selectOption("North Campus");
  await page.getByRole("button", { name: "Generate Batch from Timesheets" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save batch" })).toBeVisible();
  await dialog.locator("tbody tr").first().locator('input[type="number"]').first().fill("160");
  await dialog.getByRole("button", { name: "Save batch" }).click();
  await expect(page.getByText("Review site")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Submit review" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
});
