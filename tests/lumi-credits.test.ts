import { describe, expect, it } from "vitest";
import {
  DEFAULT_LUMI_CREDIT_CONFIG,
  costUsd,
  creditsForCost,
  lumiCreditConfigSchema,
  priceForModel,
} from "../server/lumi/creditConfig";
import { extractJson } from "../server/lumi/claudeClient";

const cfg = DEFAULT_LUMI_CREDIT_CONFIG;

describe("Lumi credits pricing", () => {
  it("default config is valid", () => {
    expect(lumiCreditConfigSchema.safeParse(cfg).success).toBe(true);
  });

  it("computes token cost from model prices", () => {
    // Haiku 5.5: $0.10 in / $0.50 out per MTok
    const usd = costUsd(cfg, "claude-haiku-5-5", { inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(usd).toBeCloseTo(0.6, 6);
  });

  it("unknown model is priced as the most expensive configured model", () => {
    expect(priceForModel(cfg, "modelo-desconhecido")).toEqual(cfg.modelPrices["claude-sonnet-5-5"]);
  });

  it("charges at least the minimum per call", () => {
    expect(creditsForCost(cfg, 0)).toBe(cfg.minCreditsPerCall);
    expect(creditsForCost(cfg, 0.000001)).toBe(cfg.minCreditsPerCall);
  });

  it("always rounds up and never charges below real cost x markup", () => {
    for (const usd of [0.0007, 0.004, 0.013, 0.2, 1.37]) {
      const credits = creditsForCost(cfg, usd);
      const chargedBrl = credits * cfg.creditValueBrl;
      expect(chargedBrl).toBeGreaterThanOrEqual(usd * cfg.usdToBrl * cfg.markup - 1e-9);
    }
  });

  it("rejects markup below 1 (would sell below cost)", () => {
    expect(lumiCreditConfigSchema.safeParse({ ...cfg, markup: 0.5 }).success).toBe(false);
  });

  it("default packs sell each credit above its maximum real cost", () => {
    const ceiling = cfg.creditValueBrl / cfg.markup;
    for (const p of cfg.packs) expect(p.priceBrl / p.credits).toBeGreaterThan(ceiling);
  });
});

describe("extractJson", () => {
  it("parses plain and fenced JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('Segue:\n```json\n{"items":[]}\n```')).toEqual({ items: [] });
  });

  it("throws when there is no JSON", () => {
    expect(() => extractJson("sem json aqui")).toThrow();
  });
});
