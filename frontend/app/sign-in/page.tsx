import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { authenticatedSession, googleConfigured } from '@/lib/auth';
import SignIn from '@/components/sign-in';

export const dynamic = 'force-dynamic';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await authenticatedSession(await headers())) redirect('/');
  return <SignIn configured={googleConfigured()} failed={Boolean((await searchParams).error)} />;
}
