import 'server-only';
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { MongoClient } from 'mongodb';
import { getSessionCookie } from 'better-auth/cookies';
import { authOptions } from './auth-config';

function createAuth() {
  if (!process.env.MONGO_DB_URL) throw new Error('Configure frontend MONGO_DB_URL');
  const options = authOptions(process.env);
  const client = new MongoClient(process.env.MONGO_DB_URL, {
    maxPoolSize: 5, serverSelectionTimeoutMS: 10000, timeoutMS: 15000,
  });
  return betterAuth({ ...options, database: mongodbAdapter(client.db('bosch'), { client }) });
}

// Initialize at request time, not during builds; reuse the pool across dev reloads.
const globals = globalThis as typeof globalThis & { manualAuth?: ReturnType<typeof createAuth> };
export function getAuth() { return globals.manualAuth ??= createAuth(); }

export function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export async function authenticatedSession(headers: Headers) {
  if (!getSessionCookie(headers, { cookiePrefix: 'manual-auth' })) return null;
  const session = await getAuth().api.getSession({ headers });
  // The browser cannot supply an owner ID. Only a validated account can own chats.
  if (!session?.user.emailVerified || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(session.user.id)) return null;
  return session;
}
