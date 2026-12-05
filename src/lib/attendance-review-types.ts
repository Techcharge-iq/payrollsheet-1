export interface AttendanceReviewIssue {
  rowNumber: number;
  kind: "employee" | "data" | "sheet";
  message: string;
  columnIndex?: number;
  value?: string;
}

export interface AttendanceReviewRow {
  rowNumber: number;
  name: string;
  identifier: string;
  trade: string;
  employeeId?: number;
}

export interface AttendanceReviewChoices {
  matches: Record<number, number>;
  skippedRows: number[];
  cells: Record<string, string>;
}

export interface AttendanceReviewCollector {
  issues: AttendanceReviewIssue[];
  rows: AttendanceReviewRow[];
  choices: AttendanceReviewChoices;
}