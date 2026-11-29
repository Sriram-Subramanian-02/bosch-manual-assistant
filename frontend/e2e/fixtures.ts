import { test as base, expect, type BrowserContext } from '@playwright/test';
import { loadEnvConfig } from '@next/env';
import { MongoClient } from 'mongodb';
import { randomBytes, randomUUID } from 'node:crypto';
import { makeSignature } from 'better-auth/crypto';

loadEnvConfig(process.cwd());

// Seed isolated test sessions in MongoDB; the application has no test bypass.
export async function loginTestAccount(context: BrowserContext, baseURL: string) {
  if (!process.env.MONGO_DB_URL || !process.env.SESSION_SECRET) throw new Error('Configure local authentication env before browser tests');
  const client = new MongoClient(process.env.MONGO_DB_URL);
  const db = client.db('bosch');
  const id = randomUUID(), token = randomBytes(32).toString('hex'), sessionId = randomUUID();
  const createdAt = new Date(), expiresAt = new Date(Date.now() + 3600_000);
  const signature = await makeSignature(token, process.env.SESSION_SECRET);
  try {
    await db.collection('manual_auth_users').insertOne({ _id: id as any, name: 'Test driver', email: `e2e-${id}@example.invalid`,
      emailVerified: true, createdAt, updatedAt: createdAt });
    await db.collection('manual_auth_sessions').insertOne({ _id: sessionId as any, userId: id, token, expiresAt, createdAt, updatedAt: createdAt });
    await context.addCookies([{ name: 'manual-auth.session_token', value: encodeURIComponent(`${token}.${signature}`),
      url: baseURL, httpOnly: true, sameSite: 'Lax', expires: expiresAt.getTime() / 1000 }]);
  } catch (error) { await client.close(); throw error; }
  return { id, async cleanup() {
    try {
      const threads = await db.collection('manual_conversations_v2').find({ owner: id }).toArray();
      await db.collection('manual_messages_v2').deleteMany({ conversation_id: { $in: threads.map(t => t.id) } });
      await db.collection('manual_conversations_v2').deleteMany({ owner: id });
      await db.collection('manual_auth_sessions').deleteMany({ userId: id });
      await db.collection('manual_auth_users').deleteOne({ _id: id as any });
    } finally { await client.close(); }
  } };
}

export const test = base.extend<{ signedIn: void }>({
  signedIn: [async ({ context, baseURL }, use) => {
    const account = await loginTestAccount(context, baseURL!);
    try { await use(); } finally { await account.cleanup(); }
  }, { auto: true }],
});
export { expect };
