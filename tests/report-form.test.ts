import { describe, expect, it } from "vitest";
import {
  buildGmbMetrics,
  defaultPeriodInput,
  emptyReportForm,
  findPreviousReport,
  parseKeywords,
  suggestSummary,
  variation,
} from "../src/components/portal/reportForm";

describe("report form helpers", () => {
  it("defaults to the month that just closed", () => {
    expect(defaultPeriodInput(new Date(2026, 11, 8))).toBe("2026-11");
    expect(defaultPeriodInput(new Date(2027, 0, 5))).toBe("2026-12");
  });

  it("parses keywords with optional counts", () => {
    expect(parseKeywords("salão de beleza: 120\nmanicure perto de mim 45\nescova")).toEqual([
      { keyword: "salão de beleza", count: 120 },
      { keyword: "manicure perto de mim", count: 45 },
      { keyword: "escova" },
    ]);
  });

  it("builds metrics without invented rating or ranking", () => {
    const g = buildGmbMetrics(emptyReportForm({ calls: 10, directionRequests: 5 }));
    expect(g.totalInteractions).toBe(15);
    expect("rating" in g).toBe(false);
    expect("rankingPosition" in g).toBe(false);
  });

  it("computes variation only when there is a previous value", () => {
    expect(variation(15, 10)).toBe(50);
    expect(variation(15, 0)).toBeNull();
    expect(variation(15, undefined)).toBeNull();
  });

  it("finds the previous performance report of the same client, ignoring LocalScore", () => {
    const base = { salonId: "s", clientName: "C", title: "t", period: "p", summary: "", metrics: {}, status: "published" };
    const reports = [
      { ...base, id: "a", clientId: "c1", periodKey: "2026-09", gmbMetrics: { calls: 1 } },
      { ...base, id: "b", clientId: "c1", periodKey: "2026-10", gmbMetrics: { calls: 2 }, reportType: "local_score" },
      { ...base, id: "c", clientId: "c1", periodKey: "2026-10", gmbMetrics: { calls: 3 } },
      { ...base, id: "d", clientId: "c2", periodKey: "2026-10", gmbMetrics: { calls: 4 } },
    ] as never[];
    expect(findPreviousReport(reports, "c1", "2026-11")?.id).toBe("c");
  });

  it("summary uses only typed numbers", () => {
    const text = suggestSummary(emptyReportForm({ period: "Novembro / 2026", calls: 12, directionRequests: 30 }));
    expect(text).toContain("42 interações");
    expect(text).not.toMatch(/Top|ranking/i);
  });
});
