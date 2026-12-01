import { describe, expect, it } from "vitest";
import { parseTimesheetOcr } from "../timesheet-ocr";

describe("parseTimesheetOcr", () => {
  it("maps numbers to Present, A to Absent and F to weekly off", () => {
    const r = parseTimesheetOcr("1 06:00 17:00 10\n2 | A\n3 F\n17 9.5\nName Arshad 8");
    expect(r[1]).toEqual({ status: "PRESENT", hours: 10 });
    expect(r[2]).toEqual({ status: "ABSENT" });
    expect(r[3]).toEqual({ status: "WEEKLY_OFF" });
    expect(r[17]).toEqual({ status: "PRESENT", hours: 9.5 });
    expect(Object.keys(r)).toHaveLength(4);
  });
  it("ignores days beyond the month", () => {
    expect(parseTimesheetOcr("31 8", 30)).toEqual({});
  });
});
