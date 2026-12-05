import { describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {} }));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

import { readAttendanceReviewSource, reviewAttendanceImport, type AttendanceReviewSource } from "../attendance-import";

const employees = [{ id: 12, name: "Sam Worker", id_number: "EMP-12" }, { id: 13, name: "Lee Worker", id_number: "EMP-13" }];
const defaults = { site: "Sumail Hospital", foreman: "Ali" };
const header = ["Worker Name", "Worker ID", "Trade", ...Array.from({ length: 7 }, (_, index) => `${index + 1}-Nov`)];
function source(...rows: string[][]): AttendanceReviewSource { return { format: "matrix", grid: [header, ...rows] }; }

describe("attendance import review", () => {
  it("collects all unmatched employees and invalid cells, retaining valid records", () => {
    const result = reviewAttendanceImport(source(["Unknown A", "", "Mason", "bad", "-2"], ["Unknown B", "", "Helper", "25"], ["Sam Worker", "EMP-12", "Mason", "8", "F", "A"]), employees, "2026-11", defaults);
    expect(result.issues.filter((issue) => issue.kind === "employee").map((issue) => issue.rowNumber)).toEqual([2, 3]);
    expect(result.issues.filter((issue) => issue.kind === "data").map((issue) => [issue.rowNumber, issue.columnIndex])).toEqual([[2, 3], [2, 4], [3, 3]]);
    expect(result.records.map((row) => row.status)).toEqual(["PRESENT", "WEEKLY_OFF", "ABSENT"]);
  });

  it("explicitly maps an unmatched row to an existing employee without creating one", () => {
    const result = reviewAttendanceImport(source(["Incorrect name", "Wrong ID", "Mason", "8", "F", "A"]), employees, "2026-11", defaults, { matches: { 2: 13 }, skippedRows: [], cells: {} });
    expect(result.issues).toEqual([]);
    expect(result.records.map((row) => row.employeeId)).toEqual([13, 13, 13]);
    expect(result.records[0]).toMatchObject({ employeeName: "Lee Worker", inTime: "06:00", outTime: "14:00" });
    expect(employees).toHaveLength(2);
  });

  it("skips all attendance and errors from explicitly skipped employee rows", () => {
    const result = reviewAttendanceImport(source(["Unknown", "", "", "bad"], ["Sam Worker", "EMP-12", "", "8"]), employees, "2026-11", defaults, { matches: {}, skippedRows: [2], cells: {} });
    expect(result.issues).toEqual([]);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.employeeId).toBe(12);
  });

  it("revalidates corrected cells and preserves the original uploaded sheet", () => {
    const sheet = source(["Sam Worker", "EMP-12", "", "bad", "-", ""]);
    const result = reviewAttendanceImport(sheet, employees, "2026-11", defaults, { matches: {}, skippedRows: [], cells: { "2:3": "10" } });
    expect(result.issues).toEqual([]);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.outTime).toBe("16:00");
    if (sheet.format === "matrix") expect(sheet.grid[1]?.[3]).toBe("bad");
  });

  it("blocks duplicate employee dates created by manual matching", () => {
    const result = reviewAttendanceImport(source(["Sam Worker", "EMP-12", "", "8"], ["Other", "", "", "9"]), employees, "2026-11", defaults, { matches: { 3: 12 }, skippedRows: [], cells: {} });
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.message).toContain("more than one entry for 2026-11-01");
    expect(result.records).toHaveLength(1);
  });

  it("does not guess ambiguous employees or accept a nonexistent manual ID", () => {
    const sheet = source(["Sam Worker", "", "", "8"]);
    const ambiguous = reviewAttendanceImport(sheet, [...employees, { id: 14, name: "Sam Worker" }], "2026-11", defaults);
    expect(ambiguous.issues[0]?.kind).toBe("employee");
    expect(ambiguous.records).toEqual([]);
    const invalid = reviewAttendanceImport(sheet, employees, "2026-11", defaults, { matches: { 2: 999 }, skippedRows: [], cells: {} });
    expect(invalid.issues[0]?.kind).toBe("employee");
    expect(invalid.records).toEqual([]);
  });

  it("retains ID-first matching when the uploaded name belongs to another employee", () => {
    const result = reviewAttendanceImport(source(["Lee Worker", "EMP-12", "", "8"]), employees, "2026-11", defaults);
    expect(result.issues).toEqual([]);
    expect(result.records[0]?.employeeId).toBe(12);
  });

  it("collects all wrong-month headers and still finds employee issues", () => {
    const result = reviewAttendanceImport({ format: "matrix", grid: [header.map((cell) => cell.replace("Nov", "Oct")), ["Unknown", "", "", "8"]] }, employees, "2026-11", defaults);
    expect(result.issues.filter((issue) => issue.message.includes("does not match the selected month"))).toHaveLength(7);
    expect(result.issues.some((issue) => issue.kind === "employee")).toBe(true);
    expect(result.records).toEqual([]);
  });

  it("lets missing site and foreman be supplied during review", () => {
    const sheet = source(["Sam Worker", "EMP-12", "", "8"]);
    expect(reviewAttendanceImport(sheet, employees, "2026-11").issues.some((issue) => issue.kind === "sheet")).toBe(true);
    const fixed = reviewAttendanceImport(sheet, employees, "2026-11", defaults);
    expect(fixed.issues).toEqual([]);
    expect(fixed.records[0]?.site).toBe("Sumail Hospital");
  });

  it("reads a real CSV into review and resolves all row-based issues in one pass", async () => {
    const file = new File(["Employee,Date,Status,Hours\nUnknown,2026-10-01,invalid,-2\nSam Worker,2026-11-01,Present,8"], "attendance.csv");
    const uploaded = await readAttendanceReviewSource(file);
    const result = reviewAttendanceImport(uploaded, employees, "2026-11", defaults);
    expect(result.issues.filter((issue) => issue.rowNumber === 2)).toHaveLength(4);
    expect(result.records).toHaveLength(1);
    const fixed = reviewAttendanceImport(uploaded, employees, "2026-11", defaults, { matches: {}, skippedRows: [2], cells: {} });
    expect(fixed.issues).toEqual([]);
    expect(fixed.records[0]?.employeeId).toBe(12);
  });
});