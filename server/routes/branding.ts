/**
 * Logo do salão (white label do salão, não do sistema).
 *
 * A logo aparece só nas áreas do próprio salão: painel, página de agendamento online e
 * confirmação de horário. O nome e a logo do LumièreOS (menu, login, ícone do app) não mudam.
 * A imagem é reduzida no servidor e guardada no documento do salão (salons/{id}.branding).
 */
import { Router, type Request, type Response } from "express";
import sharp from "sharp";
import { z } from "zod";
import { getAdminDb } from "../shared/firebaseAdmin.js";
import { verifyIdToken, resolvePlatformAdmin } from "../shared/auth.js";

export const brandingRoutes = Router();

const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB
const LOGO_SIZE = 256;

const uploadSchema = z.object({
  salonId: z.string().min(1).max(128),
  imageBase64: z.string().min(20),
});

const removeSchema = z.object({ salonId: z.string().min(1).max(128) });

async function canEditBranding(req: Request, salonId: string): Promise<{ ok: boolean; status?: number; error?: string }> {
  let decoded: { uid?: string; email?: string } | null = null;
  try {
    decoded = await verifyIdToken(req);
  } catch {
    return { ok: false, status: 401, error: "Faça login novamente." };
  }
  const db = getAdminDb();
  if (await resolvePlatformAdmin(decoded, db)) return { ok: true };

  const uid = String(decoded?.uid || "");
  const [salonSnap, userSnap] = await Promise.all([
    db.collection("salons").doc(salonId).get(),
    db.collection("users").doc(uid).get(),
  ]);
  if (!salonSnap.exists) return { ok: false, status: 404, error: "Salão não encontrado." };
  if (salonSnap.data()?.ownerId === uid) return { ok: true };
  const u = userSnap.exists ? userSnap.data() || {} : {};
  if (u.salonId === salonId && ["owner", "admin", "manager"].includes(String(u.role || ""))) return { ok: true };
  return { ok: false, status: 403, error: "Só o proprietário ou o gerente do salão pode alterar a logo." };
}

function decodeBase64Image(input: string): Buffer {
  const data = input.includes(",") ? input.split(",")[1] : input;
  return Buffer.from(data, "base64");
}

brandingRoutes.post("/logo", async (req: Request, res: Response) => {
  const parsed = uploadSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ ok: false, error: "Envie a imagem da logo." });
  const { salonId, imageBase64 } = parsed.data;

  const access = await canEditBranding(req, salonId);
  if (!access.ok) return res.status(access.status || 403).json({ ok: false, error: access.error });

  const input = decodeBase64Image(imageBase64);
  if (input.length > MAX_INPUT_BYTES) {
    return res.status(413).json({ ok: false, error: "A imagem passa de 5 MB. Use um arquivo menor." });
  }

  try {
    const meta = await sharp(input).metadata();
    if (!meta.format || !["png", "jpeg", "webp", "svg", "gif"].includes(meta.format)) {
      return res.status(400).json({ ok: false, error: "Use uma imagem PNG, JPG, WEBP ou SVG." });
    }
    const out = await sharp(input, { animated: false })
      .resize(LOGO_SIZE, LOGO_SIZE, { fit: "inside", withoutEnlargement: false })
      .webp({ quality: 88 })
      .toBuffer();
    const logoUrl = `data:image/webp;base64,${out.toString("base64")}`;

    await getAdminDb().collection("salons").doc(salonId).set(
      { branding: { logoUrl, logoUpdatedAt: Date.now() } },
      { merge: true }
    );
    return res.json({ ok: true, logoUrl });
  } catch (err) {
    console.error("[Branding logo]", err);
    return res.status(400).json({ ok: false, error: "Não foi possível ler essa imagem. Tente outro arquivo." });
  }
});

brandingRoutes.delete("/logo", async (req: Request, res: Response) => {
  const parsed = removeSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ ok: false, error: "Salão não informado." });
  const access = await canEditBranding(req, parsed.data.salonId);
  if (!access.ok) return res.status(access.status || 403).json({ ok: false, error: access.error });
  await getAdminDb().collection("salons").doc(parsed.data.salonId).set(
    { branding: { logoUrl: null, logoUpdatedAt: Date.now() } },
    { merge: true }
  );
  return res.json({ ok: true });
});
