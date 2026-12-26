import { describe, expect, it, vi } from "vitest";

vi.mock("../server/shared/firebaseAdmin.js", () => ({ getAdminDb: vi.fn(), getAdminMessaging: vi.fn(), isFirebaseAdminCredentialError: () => false }));
vi.mock("../server/config/env.js", () => ({ env: { app: { agencyOwnerEmails: [] } } }));

const { buildDeliveryPushCopy, todayInBrazil } = await import("../server/services/clientDeliveryNotifications");

describe("avisos de entrega ao cliente", () => {
  it("usa o horário de Brasília para o dia", () => {
    // 02:30 UTC do dia 27 ainda é dia 26 em Brasília
    expect(todayInBrazil(new Date("2026-12-27T02:30:00Z"))).toBe("2026-12-26");
    expect(todayInBrazil(new Date("2026-12-27T03:30:00Z"))).toBe("2026-12-27");
  });

  it("postagem no Google vira o aviso de publicação", () => {
    const copy = buildDeliveryPushCopy([{ title: "Postagem no perfil do Google", category: "google_meu_negocio" }], "GF");
    expect(copy.title).toContain("publicada no Google");
    expect(copy.body).toContain("perfil");
  });

  it("várias entregas no mesmo dia viram um aviso só", () => {
    const copy = buildDeliveryPushCopy(
      [
        { title: "Postagem no perfil do Google", category: "google_meu_negocio" },
        { title: "Fotos novas no perfil do Google", category: "google_meu_negocio" },
      ],
      "GF"
    );
    expect(copy.title).toContain("perfil do Google foi atualizado");
    expect(copy.body).toContain("Fotos novas");
  });
});
