import { describe, expect, it } from "vitest";
import { attendanceEmployeeOrder, compareAttendanceOrder, moveAttendanceEmployee } from "../attendance-order";

describe("saved attendance paper-sheet order", () => {
  it("keeps the exact insertion order rather than alphabetical or employee ID order", () => {
    const rows = [{ employee_id: 393, sort_order: 0 }, { employee_id: 7, sort_order: 1 }, { employee_id: 144, sort_order: 2 }];
    expect([...rows].reverse().sort(compareAttendanceOrder).map((row) => row.employee_id)).toEqual([393, 7, 144]);
  });
  it("moves a row with arrows or a drag without losing other employees", () => {
    expect(moveAttendanceEmployee([393, 7, 144], 144, 393)).toEqual([144, 393, 7]);
    expect(moveAttendanceEmployee([393, 7, 144], 393, 7)).toEqual([7, 393, 144]);
  });
  it("uses the latest saved daily order across monthly attendance and payroll sheets", () => {
    expect(attendanceEmployeeOrder([
      { employee_id: 7, sort_order: 0, work_date: "2026-11-01" },
      { employee_id: 393, sort_order: 1, work_date: "2026-11-01" },
      { employee_id: 393, sort_order: 0, work_date: "2026-11-20" },
      { employee_id: 7, sort_order: 1, work_date: "2026-11-20" },
    ])).toEqual([393, 7]);
  });
  it("preserves stable legacy order and ignores an invalid move", () => {
    expect(attendanceEmployeeOrder([{ employee_id: 8 }, { employee_id: 3 }])).toEqual([8, 3]);
    expect(moveAttendanceEmployee([8, 3], 99, 8)).toEqual([8, 3]);
  });
});