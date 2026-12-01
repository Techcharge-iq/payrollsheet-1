export interface OrderedAttendance {
  employee_id: number | "";
  sort_order?: number | null;
  work_date?: string;
}

export function compareAttendanceOrder(a: OrderedAttendance, b: OrderedAttendance): number {
  return (a.sort_order ?? Number.MAX_SAFE_INTEGER) - (b.sort_order ?? Number.MAX_SAFE_INTEGER);
}

/** The latest saved paper-sheet order wins; employees missing there follow in first-seen order. */
export function attendanceEmployeeOrder(entries: OrderedAttendance[]): number[] {
  const ordered = [...entries].sort((a, b) =>
    (b.work_date ?? "").localeCompare(a.work_date ?? "") || compareAttendanceOrder(a, b));
  return [...new Set(ordered.flatMap((entry) => entry.employee_id === "" ? [] : [entry.employee_id]))];
}

export function moveAttendanceEmployee(ids: number[], employeeId: number, targetId: number): number[] {
  const from = ids.indexOf(employeeId);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const result = [...ids];
  result.splice(from, 1);
  result.splice(to, 0, employeeId);
  return result;
}