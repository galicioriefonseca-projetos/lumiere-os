// Identificação da conta demonstração no app. Os dados de exemplo são gravados pelo
// servidor (ver src/lib/demo/tutorialSeed.ts e server/services/demoSeedService.ts).
export { DEMO_SALON_ID, DEMO_SEED_VERSION } from './demo/tutorialSeed.js';

export function isDemoEmailAddress(email?: string | null): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  return normalized === 'demo@lumiereos.com.br';
}
