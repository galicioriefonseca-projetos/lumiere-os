import { describe, expect, it, vi } from 'vitest';

vi.mock('../server/config/env.js', () => ({
  env: { app: { platformAdminEmail: ' Admin@GF.com , agencia@gf.com ', agencyOwnerEmails: [] } },
}));
vi.mock('../server/firebaseAdmin.js', () => ({ getAdminAuth: () => ({}), getAdminDb: () => ({}) }));
vi.mock('../server/shared/firebaseAdmin.js', () => ({ getAdminAuth: () => ({}), getAdminDb: () => ({}) }));

import { isVerifiedPlatformAdminEmail } from '../server/shared/auth.js';

describe('PLATFORM_ADMIN_EMAIL com mais de um e-mail', () => {
  it('aceita qualquer e-mail da lista, sem diferenciar maiúsculas', () => {
    expect(isVerifiedPlatformAdminEmail({ email: 'admin@gf.com', email_verified: true })).toBe(true);
    expect(isVerifiedPlatformAdminEmail({ email: 'AGENCIA@gf.com', email_verified: true })).toBe(true);
  });
  it('recusa e-mail fora da lista ou não verificado', () => {
    expect(isVerifiedPlatformAdminEmail({ email: 'outro@gf.com', email_verified: true })).toBe(false);
    expect(isVerifiedPlatformAdminEmail({ email: 'agencia@gf.com', email_verified: false })).toBe(false);
  });
});
