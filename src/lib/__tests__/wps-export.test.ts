import { describe, expect, it } from "vitest";
import { createWpsCsv, parseCsvHeader, wpsFilename } from "../wps-export";

describe("WPS export", () => {
  it("maps employee and payment data to the selected bank headers", () => {
    const csv = createWpsCsv(
      ["Worker ID", "Employee", "Net Pay", "Already Paid"],
      {
        "Worker ID": "id_number",
        Employee: "employee_name",
        "Net Pay": "net_pay",
        "Already Paid": "paid",
      },
      [
        {
          id_number: "E-104",
          employee_name: 'Nadia "N" Ali',
          net_pay: 246.5,
          paid: 100,
        },
      ],
    );

    expect(csv).toBe(
      '"Worker ID","Employee","Net Pay","Already Paid"\r\n"E-104","Nadia ""N"" Ali","246.5","100"',
    );
  });

  it("parses quoted bank headers and rejects duplicate or empty columns", () => {
    expect(parseCsvHeader('\uFEFF"Employee, Name",Amount')).toEqual(["Employee, Name", "Amount"]);
    expect(() => parseCsvHeader("Employee,Employee")).toThrow("duplicate column names");
    expect(() => parseCsvHeader("Employee,")).toThrow("non-empty CSV header");
  });

  it("validates the Oman WPS filename fields", () => {
    expect(wpsFilename("1234567", "ab1", "2026-10-31", 2)).toBe(
      "SIF_1234567_AB1_20261031_002.csv",
    );
    expect(() => wpsFilename("123456789012345678", "AB", "2026-10-31", 1)).toThrow(
      "Commercial Registration",
    );
  });
});
