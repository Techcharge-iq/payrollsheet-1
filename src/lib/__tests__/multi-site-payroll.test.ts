import { describe, expect, it } from "vitest";
import { advanceRecoverySite, lastActiveSite, proratedFood, siteAdvanceDeduction, siteDayShare } from "../multi-site-payroll";

const entries = [
  ...Array.from({ length: 15 }, (_, i) => ({ work_date: `2026-10-${String(i + 1).padStart(2, "0")}`, site: "A", status: "PRESENT" })),
  ...Array.from({ length: 15 }, (_, i) => ({ work_date: `2026-10-${String(i + 16).padStart(2, "0")}`, site: "B", status: "PRESENT" })),
];

describe("multi-site payroll", () => {
  it("prorates food by site days", () => {
    expect(siteDayShare(entries, "A")).toBe(0.5);
    expect(proratedFood(30, siteDayShare(entries, "A"))).toBe(15);
  });
  it("last active site is the latest attendance date", () => {
    expect(lastActiveSite(entries)).toBe("B");
  });
  it("keeps recorded active attendance ahead of deployment fallback", () => {
    expect(advanceRecoverySite("2026-10", entries, [{ site: "A", effective_from: "2026-10-31", effective_to: null }], ["A", "B"])).toBe("B");
  });
  it("selects the final deployment even if it ended before month end", () => {
    const deployments = [
      { site: "A", effective_from: "2026-10-01", effective_to: "2026-10-15" },
      { site: "B", effective_from: "2026-10-16", effective_to: "2026-10-28" },
    ];
    expect(advanceRecoverySite("2026-10", [], deployments, ["A", "B"])).toBe("B");
  });
  it("rejects conflicting same-date deployments instead of arbitrarily choosing a site", () => {
    expect(advanceRecoverySite("2026-10", [], [
      { site: "A", effective_from: "2026-10-01", effective_to: null },
      { site: "B", effective_from: "2026-10-01", effective_to: null },
    ], ["A"])).toBeNull();
  });
  it("ignores previous-month attendance and expired deployments", () => {
    expect(advanceRecoverySite("2026-10", [{ work_date: "2026-09-30", site: "A", status: "PRESENT" }],
      [{ site: "A", effective_from: "2026-09-01", effective_to: "2026-09-30" }], ["B"])).toBe("B");
  });
  it("normalizes a sole monthly batch site without requiring daily records", () => {
    expect(advanceRecoverySite("2026-10", [], [], [" Sumail Hospital ", "sumail hospital"])).toBe("sumail hospital");
  });
  it("earlier transfer site gets zero advance deduction", () => {
    expect(siteAdvanceDeduction({ pendingAdvance: 100, grossSitePay: 300, proratedFood: 15, isLastSite: false })).toBe(0);
  });
  it("caps advance at net earnings and leaves remainder", () => {
    expect(siteAdvanceDeduction({ pendingAdvance: 500, grossSitePay: 300, proratedFood: 15, isLastSite: true })).toBe(285);
    expect(siteAdvanceDeduction({ pendingAdvance: 100, grossSitePay: 300, proratedFood: 15, isLastSite: true })).toBe(100);
  });
});
