import crypto from "crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildTemplatePayload,
  decryptSecret,
  encryptSecret,
  getGraphApiVersion,
  normalizeStatusEvent,
  shouldAdvanceStatus,
  verifyMetaSignature,
} from "../server/whatsapp/cloudApi";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("WhatsApp token encryption", () => {
  it("round-trips with a configured key and never stores plaintext", () => {
    process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = "k".repeat(48);
    const enc = encryptSecret("EAAG-secret-token");
    expect(enc.startsWith("enc:v1:")).toBe(true);
    expect(enc).not.toContain("EAAG");
    expect(decryptSecret(enc)).toBe("EAAG-secret-token");
  });

  it("refuses to encrypt without a strong key", () => {
    process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = "short";
    expect(() => encryptSecret("x")).toThrow();
  });

  it("returns empty string with the wrong key and passes legacy plaintext through", () => {
    process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = "a".repeat(40);
    const enc = encryptSecret("token");
    process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY = "b".repeat(40);
    expect(decryptSecret(enc)).toBe("");
    expect(decryptSecret("legacy-plain")).toBe("legacy-plain");
  });
});

describe("Meta webhook signature", () => {
  const secret = "app-secret";
  const raw = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
  const sig = `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;

  it("accepts a signature computed over the raw body", () => {
    expect(verifyMetaSignature(raw, sig, secret)).toBe(true);
  });

  it("rejects tampered bodies, missing raw body, missing secret or bad header", () => {
    expect(verifyMetaSignature(Buffer.from(raw.toString() + " "), sig, secret)).toBe(false);
    expect(verifyMetaSignature(undefined, sig, secret)).toBe(false);
    expect(verifyMetaSignature(raw, sig, "")).toBe(false);
    expect(verifyMetaSignature(raw, "sha1=abc", secret)).toBe(false);
  });
});

describe("Graph API version", () => {
  it("defaults to a supported version and ignores malformed overrides", () => {
    delete process.env.WHATSAPP_GRAPH_API_VERSION;
    expect(getGraphApiVersion()).toBe("v25.0");
    process.env.WHATSAPP_GRAPH_API_VERSION = "latest";
    expect(getGraphApiVersion()).toBe("v25.0");
    process.env.WHATSAPP_GRAPH_API_VERSION = "v26.0";
    expect(getGraphApiVersion()).toBe("v26.0");
  });
});

describe("Template payload", () => {
  it("maps body variables and quick-reply payloads in order", () => {
    const payload = buildTemplatePayload({
      to: "5511999999999",
      templateName: "confirmacao_agendamento",
      languageCode: "pt_BR",
      bodyParams: ["Ana", "Essenza", "Corte", "Laís", "10/12/2026", "14:00"],
      quickReplyPayloads: ["CONFIRM_APPT|s|a|t", "CANCEL_APPT|s|a|t"],
    }) as { template: { name: string; components: Array<Record<string, unknown>> } };
    expect(payload.template.name).toBe("confirmacao_agendamento");
    expect(payload.template.components).toHaveLength(3);
    expect(payload.template.components[1]).toMatchObject({ sub_type: "quick_reply", index: "0" });
    expect(payload.template.components[2]).toMatchObject({ index: "1" });
  });
});

describe("Delivery statuses", () => {
  it("normalizes Meta status with pricing and friendly errors", () => {
    const st = normalizeStatusEvent({
      id: "wamid.1",
      status: "failed",
      timestamp: "1765000000",
      errors: [{ code: 131047, title: "Re-engagement message" }],
    });
    expect(st?.status).toBe("failed");
    expect(st?.errorMessage).toContain("24 horas");
    expect(normalizeStatusEvent({ id: "x", status: "weird" })).toBeNull();
  });

  it("only moves forward, and failed always wins", () => {
    expect(shouldAdvanceStatus("accepted", "sent")).toBe(true);
    expect(shouldAdvanceStatus("read", "delivered")).toBe(false);
    expect(shouldAdvanceStatus("delivered", "failed")).toBe(true);
    expect(shouldAdvanceStatus("failed", "read")).toBe(false);
  });
});
