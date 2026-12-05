import { describe, expect, it } from "vitest";
import { attendanceMatrixTemplate, isMatrixHeader, recordsFromMatrix } from "../attendance-matrix";

const employees = [
  { id: 12, name: "Md Selim", id_number: "123070139" },
  { id: 13, name: "MD Rasel 1", id_number: "127746916" },
];

function sheet(cells: string[], name = "Md.Selim", id = "123070139", header = "Worker Name", dates?: string[]) {
  return [
    ["MITC | MODERN INVESTMENT & TRADING COMPANY SPC"],
    ["MONTHLY LABOUR ATTENDANCE SHEET | NOVEMBER 2026"],
    ["Project : Khimji Mall", "Month : November 2026"],
    ["Foreman: Didar Alam", "Client : IRIS"],
    ["S. No.", header, "Trade", "Worker ID", ...(dates ?? Array.from({ length: 7 }, (_, i) => `${i + 1}-Nov`)), "Total Hours"],
    ["1", name, "Mason", id, ...Array.from({ length: 7 }, (_, index) => cells[index] ?? ""), "999"],
    ["", "Total", "", "", "999"],
  ];
}

describe("printed monthly attendance sheets", () => {
  it.each(["Worker Name", "Employee Name", "Name", "Name of staff"])("recognizes %s with dated columns", (header) => {
    expect(isMatrixHeader(sheet(["11."], "Md.Selim", "123070139", header)[4] ?? [])).toBe(true);
  });

  it("imports metadata, IDs and net hours from the illustrated sheet without treating project headings as employees", () => {
    const records = recordsFromMatrix(sheet(["11."]), employees, "2026-11");
    expect(records).toEqual([{
      employeeId: 12, employeeName: "Md Selim", workDate: "2026-11-01",
      site: "Khimji Mall", foreman: "Didar Alam", status: "PRESENT",
      inTime: "06:00", outTime: "17:00", breakHours: 0, overtimeHours: 0,
    }]);
  });

  it("uses Worker ID before a conflicting name without creating or duplicating employees", () => {
    expect(recordsFromMatrix(sheet(["8"], "MD Rasel 1"), employees, "2026-11")[0]?.employeeId).toBe(12);
  });

  it("falls back to punctuation-normalized names when the ID is absent or unknown", () => {
    expect(recordsFromMatrix(sheet(["8"], "MD. Rasel -1", "unknown"), employees, "2026-11")[0]?.employeeId).toBe(13);
  });

  it("rejects ambiguous name matches rather than assigning to the wrong employee", () => {
    expect(() => recordsFromMatrix(sheet(["8"], "Md.Selim", ""), [
      ...employees, { id: 14, name: "Md. Selim", id_number: "other" },
    ], "2026-11")).toThrow("Use a unique Worker ID");
  });

  it("rejects duplicate IDs even when the name could resolve the ambiguity", () => {
    expect(() => recordsFromMatrix(sheet(["8"]), [
      ...employees, { id: 14, name: "Other", id_number: "123070139" },
    ], "2026-11")).toThrow("Use a unique Worker ID");
  });

  it.each(["F", "FRI", "O", "OFF"])("imports %s as weekly off with no punches", (code) => {
    expect(recordsFromMatrix(sheet([code]), employees, "2026-11")[0]).toMatchObject({
      status: "WEEKLY_OFF", inTime: null, outTime: null,
    });
  });

  it.each([["A", "ABSENT"], ["a", "ABSENT"], ["L", "LEAVE"]])("imports %s as %s", (code, status) => {
    expect(recordsFromMatrix(sheet([code]), employees, "2026-11")[0]?.status).toBe(status);
  });

  it("leaves blank and dash dates unrecorded", () => {
    expect(recordsFromMatrix(sheet(["", "-", "--", "8", "", "—"]), employees, "2026-11")
      .map((row) => row.workDate)).toEqual(["2026-11-04"]);
  });

  it("uses explicit defaults before sheet metadata", () => {
    expect(recordsFromMatrix(sheet(["8"]), employees, "2026-11", { site: "L&T", foreman: "Ali" })[0])
      .toMatchObject({ site: "L&T", foreman: "Ali" });
  });

  it.each(["01-Nov", "1-Nov-2026", "1-Nov-26", "2026-11-01"])("accepts dated column %s", (date) => {
    const dates = [date, ...Array.from({ length: 6 }, (_, i) => `${i + 2}-Nov`)];
    expect(recordsFromMatrix(sheet(["8"], undefined, undefined, undefined, dates), employees, "2026-11")[0]?.workDate)
      .toBe("2026-11-01");
  });

  it.each(["1-Oct", "1-Nov-2025"])("rejects %s rather than posting to the wrong month", (date) => {
    expect(() => recordsFromMatrix(sheet(["8"], undefined, undefined, undefined,
      [date, "2-Nov", "3-Nov", "4-Nov", "5-Nov", "6-Nov", "7-Nov"]), employees, "2026-11"))
      .toThrow("selected month");
  });

  it("rejects duplicate day columns", () => {
    expect(() => recordsFromMatrix(sheet(["8"], undefined, undefined, undefined,
      ["1-Nov", "1-Nov", "3-Nov", "4-Nov", "5-Nov", "6-Nov", "7-Nov"]), employees, "2026-11"))
      .toThrow("duplicate columns");
  });

  it("rejects incomplete site metadata before allowing a save", () => {
    const rows = sheet(["8"]);
    rows[2] = [];
    expect(() => recordsFromMatrix(rows, employees, "2026-11")).toThrow("Site and foreman are required");
  });
});

describe("monthly matrix sample calendar", () => {
  it.each([["2026-11", "30-Nov"], ["2026-12", "31-Dec"], ["2028-02", "29-Feb"], ["2027-02", "28-Feb"]])(
    "creates only valid daily columns for %s", (month, lastDay) => {
      const csv = attendanceMatrixTemplate(month);
      const header = csv.split("\r\n")[0] ?? "";
      expect(header.endsWith(`"${lastDay}"`)).toBe(true);
    },
  );
});