import { describe, expect, it } from "vitest";
import {
  ACTION_LIMITS,
  DEFAULT_LUMI_CREDIT_CONFIG,
  LUMI_FEATURES,
  cheapestCreditBrl,
  costUsd,
  lumiCreditConfigSchema,
  priceForModel,
  pricingProblems,
  worstCaseCostBrl,
} from "../server/lumi/creditConfig";
import { extractJson } from "../server/lumi/claudeClient";
import { monthKey } from "../server/lumi/creditWallet";

const cfg = DEFAULT_LUMI_CREDIT_CONFIG;
const HAIKU = "claude-haiku-5-5";

describe("Lumi credits pricing (preço fixo por ação)", () => {
  it("default config is valid", () => {
    expect(lumiCreditConfigSchema.safeParse(cfg).success).toBe(true);
  });

  it("computes token cost from model prices", () => {
    // Haiku 5.5: $0.10 in / $0.50 out per MTok
    expect(costUsd(cfg, HAIKU, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(0.6, 6);
  });

  it("unknown model is priced as the most expensive configured model", () => {
    expect(priceForModel(cfg, "modelo-desconhecido")).toEqual(cfg.modelPrices["claude-sonnet-5-5"]);
  });

  it("every action has limits and a price", () => {
    for (const f of LUMI_FEATURES) {
      expect(ACTION_LIMITS[f].maxOutputTokens).toBeGreaterThan(0);
      expect(cfg.actionPrices[f]).toBeGreaterThan(0);
    }
  });

  it("default prices cover worst-case cost x margin on Haiku", () => {
    expect(pricingProblems(cfg, HAIKU)).toEqual([]);
    const perCredit = cheapestCreditBrl(cfg);
    for (const f of LUMI_FEATURES) {
      expect(cfg.actionPrices[f] * perCredit).toBeGreaterThanOrEqual(worstCaseCostBrl(cfg, HAIKU, f) * cfg.minMargin);
    }
  });

  it("flags prices that would sell below cost (e.g. on a pricier model)", () => {
    expect(pricingProblems(cfg, "claude-sonnet-5-5").length).toBeGreaterThan(0);
  });

  it("cheapest credit uses the best-value active pack", () => {
    expect(cheapestCreditBrl(cfg)).toBeCloseTo(129.9 / 1000, 6);
  });

  it("rejects margin below 1", () => {
    expect(lumiCreditConfigSchema.safeParse({ ...cfg, minMargin: 0.5 }).success).toBe(false);
  });
});

describe("monthKey", () => {
  it("uses São Paulo time zone", () => {
    // 01/01/2027 01:00 UTC = 31/12/2026 22:00 em São Paulo
    expect(monthKey(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12");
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

describe("credit purchase reference", async () => {
  const { buildPurchaseReference, parsePurchaseReference, isCreditPurchaseReference } = await import(
    "../server/lumi/creditPurchase"
  );

  it("round-trips salon and purchase ids", () => {
    const ref = buildPurchaseReference("salon_ABC-1", "p9XyZ");
    expect(isCreditPurchaseReference(ref)).toBe(true);
    expect(parsePurchaseReference(ref)).toEqual({ salonId: "salon_ABC-1", purchaseId: "p9XyZ" });
  });

  it("rejects other or malformed references", () => {
    expect(isCreditPurchaseReference("salon_ABC")).toBe(false);
    expect(parsePurchaseReference("manual-migration:salon_ABC")).toBeNull();
    expect(parsePurchaseReference("lumicredits:salon/../x:p1")).toBeNull();
    expect(parsePurchaseReference("lumicredits:salon_ABC")).toBeNull();
  });
});

describe("personal purchase helpers", async () => {
  const { buildPersonalReference, parsePersonalReference, isValidCpf, isCreditPurchaseReference } = await import(
    "../server/lumi/creditPurchase"
  );

  it("round-trips user purchase reference and does not collide with salon refs", () => {
    const ref = buildPersonalReference("uid_123", "pX");
    expect(parsePersonalReference(ref)).toEqual({ uid: "uid_123", purchaseId: "pX" });
    expect(isCreditPurchaseReference(ref)).toBe(false);
  });

  it("validates CPF check digits", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("529.982.247-24")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false);
    expect(isValidCpf("123")).toBe(false);
  });
});
