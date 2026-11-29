import Companion from '@/components/companion';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { authenticatedSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const session = await authenticatedSession(await headers());
  if (!session) redirect('/sign-in');
  return <Companion user={{ name: session.user.name, email: session.user.email }} />;
}
