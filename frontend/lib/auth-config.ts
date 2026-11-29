import { randomUUID } from 'node:crypto';
import type { BetterAuthOptions } from 'better-auth';
import { isLoopbackOrigin } from './origin';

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
  return {
    appName: 'Manual', baseURL: base.origin, secret,
    // Local previews use changing ports. Only development accepts loopback origins.
    trustedOrigins: env.NODE_ENV === 'development' ? (request) => {
      const origin = request?.headers.get('origin');
      return [base.origin, ...(isLoopbackOrigin(origin) ? [origin!] : [])];
    } : [base.origin],
    emailAndPassword: {
      enabled: true, minPasswordLength: 12, maxPasswordLength: 128,
      autoSignIn: true,
      // No email delivery service is configured. Do not mark addresses verified.
      requireEmailVerification: false,
    },
    user: { modelName: 'manual_auth_users' },
    session: {
      modelName: 'manual_auth_sessions', expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24, cookieCache: { enabled: false },
    },
    account: {
      modelName: 'manual_auth_credentials',
      accountLinking: { enabled: false },
    },
    verification: { modelName: 'manual_auth_verifications' },
    rateLimit: {
      enabled: true, storage: 'database', modelName: 'manual_auth_rate_limits',
      window: 60, max: 60,
      customRules: {
        '/sign-in/email': { window: 60, max: 10 },
        '/sign-up/email': { window: 60, max: 5 },
      },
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
