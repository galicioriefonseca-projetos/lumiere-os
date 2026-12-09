import type { NextFunction, Request, Response } from "express";

const DEMO_SALON_ID = "tutorial_lumiere_studio";
const DEMO_EMAIL = "demo@lumiereos.com.br";

/** Rotas que a própria sessão de demonstração precisa (cada uma faz a sua checagem). */
const ALLOWED_PATHS = [
  /^\/(api\/)?auth\/demo-login\/?$/,
  /^\/(api\/)?auth\/demo-reset\/?$/, // exige administrador da plataforma
  /^\/(api\/)?auth\/login\/?$/, // sincroniza o perfil da própria conta demo
  /^\/(api\/)?auth\/presence-offline\/?$/,
];

export const DEMO_READ_ONLY_MESSAGE =
  "Conta demonstração: esta ação é apenas simulada e nada foi salvo. Crie sua conta para usar de verdade.";

function decodeJwtPayload(authHeader: string | undefined): Record<string, unknown> | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const parts = authHeader.slice(7).trim().split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * A conta demonstração é somente leitura: nenhuma rota que grava, cobra ou envia algo
 * (WhatsApp, e-mail, Asaas, IA) pode ser executada por ela, nem pode gravar no salão demo.
 *
 * O token não é verificado aqui de propósito: a decisão só serve para RECUSAR. Um token
 * forjado com `is_demo` apenas bloqueia o próprio autor; quem não é demo segue para as
 * rotas, que verificam o token normalmente.
 */
export function demoReadOnlyGuard(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
  if (ALLOWED_PATHS.some((re) => re.test(req.path))) return next();

  const payload = decodeJwtPayload(req.headers.authorization);
  const isDemoSession =
    payload?.is_demo === true || String(payload?.email || "").toLowerCase() === DEMO_EMAIL;

  let targetsDemoSalon = false;
  if (!isDemoSession) {
    const haystack = `${req.originalUrl} ${JSON.stringify(req.body ?? "")}`;
    targetsDemoSalon = haystack.includes(DEMO_SALON_ID);
  }

  if (isDemoSession || targetsDemoSalon) {
    return res.status(403).json({ ok: false, code: "DEMO_READ_ONLY", demo: true, error: DEMO_READ_ONLY_MESSAGE });
  }
  return next();
}
