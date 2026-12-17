import { describe, expect, it } from "vitest";
import { nfeKeyCheckDigit, parseNfeAccessKey, formatNfeAccessKey } from "../src/lib/nfeAccessKey";
import { logEntry, readAudit, statusAuditFields, actorFrom, sourceLabel } from "../src/lib/appointmentAudit";

describe("chave de acesso da NF-e (leitor do DANFE)", () => {
  const base = "3526121234567800019055001000012345100000001";
  const key = base + nfeKeyCheckDigit(base);

  it("lê UF, mês, CNPJ, série e número", () => {
    const info = parseNfeAccessKey(formatNfeAccessKey(key));
    expect(info).toMatchObject({ uf: "SP", yearMonth: "12/2026", cnpj: "12.345.678/0001-90", series: "1", number: "12345", model: "55", valid: true });
  });

  it("recusa chave com dígito errado ou tamanho errado", () => {
    const wrong = key.slice(0, 43) + String((Number(key[43]) + 1) % 10);
    expect(parseNfeAccessKey(wrong)?.valid).toBe(false);
    expect(parseNfeAccessKey("123")).toBeNull();
  });
});

describe("auditoria de agendamentos", () => {
  const actor = actorFrom({ fullName: "Maria Eduarda Souza", id: "u1" }, "u1");

  it("registra quem cancelou", () => {
    const fields = statusAuditFields("canceled", actor, 1000);
    expect(fields).toMatchObject({ canceledByUid: "u1", lastStatusByUid: "u1" });
    expect(String(fields.canceledByName)).toContain("Maria");
  });

  it("lê quem agendou, cancelou e o histórico", () => {
    const appt = {
      createdByName: "Gislaine",
      createdAt: 1,
      status: "canceled",
      canceledByName: "Laís",
      canceledAt: 5,
      statusLog: [logEntry("created", actor, 1), logEntry("canceled", actor, 5)],
    };
    const audit = readAudit(appt as never);
    expect(audit.createdByName).toBe("Gislaine");
    expect(audit.canceledByName).toBe("Laís");
    expect(audit.log).toHaveLength(2);
  });

  it("nomeia a origem quando não há pessoa", () => {
    expect(sourceLabel("avec_import")).toBe("Migrado do Avec");
  });
});
