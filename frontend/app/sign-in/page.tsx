import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { authenticatedSession } from '@/lib/auth';
import SignIn from '@/components/sign-in';

export const dynamic = 'force-dynamic';

export default async function SignInPage() {
  if (await authenticatedSession(await headers())) redirect('/');
  return <SignIn />;
}
