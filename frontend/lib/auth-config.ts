import { randomUUID } from 'node:crypto';
import type { BetterAuthOptions } from 'better-auth';

export function authOptions(env: NodeJS.ProcessEnv): BetterAuthOptions {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters');
  const base = new URL(env.BETTER_AUTH_URL || 'http://localhost:3000');
  if (base.pathname !== '/' || base.search || base.hash || base.username || base.password ||
      !['http:', 'https:'].includes(base.protocol)) throw new Error('BETTER_AUTH_URL must be an origin');
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (env.NODE_ENV === 'production' && base.protocol !== 'https:' && !loopback) {
    throw new Error('Production authentication requires an HTTPS BETTER_AUTH_URL');
  }
  const googleReady = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  return {
    appName: 'Manual', baseURL: base.origin, secret,
    trustedOrigins: [base.origin],
    socialProviders: googleReady ? { google: {
      clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!,
      prompt: 'select_account', scope: ['openid', 'email', 'profile'],
    } } : {},
    user: { modelName: 'manual_auth_users' },
    session: {
      modelName: 'manual_auth_sessions', expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24, cookieCache: { enabled: false },
    },
    account: {
      modelName: 'manual_auth_accounts', encryptOAuthTokens: true,
      accountLinking: { enabled: false },
    },
    verification: { modelName: 'manual_auth_verifications' },
    rateLimit: {
      enabled: true, storage: 'database', modelName: 'manual_auth_rate_limits',
      window: 60, max: 60,
      customRules: { '/sign-in/social': { window: 60, max: 10 } },
    },
    advanced: {
      disableOriginCheck: false, disableCSRFCheck: false,
      database: { generateId: () => randomUUID() },
      cookiePrefix: 'manual-auth', useSecureCookies: base.protocol === 'https:',
      // Vercel supplies this header; local development shares a conservative counter.
      ipAddress: { ipAddressHeaders: env.VERCEL ? ['x-vercel-forwarded-for'] : [] },
    },
  };
}
