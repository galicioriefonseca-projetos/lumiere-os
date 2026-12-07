import type { VercelRequest, VercelResponse } from '@vercel/node';
import app from '../server/app.js';

/**
 * Single Unified Serverless Function for LumièreOS Express API.
 * Handles 100% of backend routes (/api/billing, /api/auth, /api/ai, /api/push, /api/invites, etc.)
 * within a single Serverless function deployment to comply with Vercel Hobby limits (1 function used out of 12 max).
 */
export default function handler(req: VercelRequest, res: VercelResponse) {
  if (req.url) {
    // Ensure Express matches the route regardless of whether Vercel passed /api or stripped it
    if (!req.url.startsWith('/api/') && req.url !== '/api') {
      req.url = `/api${req.url.startsWith('/') ? req.url : `/${req.url}`}`;
    }
  }
  return app(req as any, res as any);
}

/**
 * Desliga o parser de corpo do runtime da Vercel: o Express (express.json/urlencoded em
 * server/app.ts) passa a ler o corpo original. Necessário para validar assinaturas sobre os
 * bytes brutos (ex.: X-Hub-Signature-256 da WhatsApp Cloud API).
 */
export const config = {
  api: {
    bodyParser: false,
  },
};
