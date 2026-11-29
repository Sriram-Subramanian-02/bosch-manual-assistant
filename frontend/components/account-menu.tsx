'use client';

import { useEffect, useState } from 'react';
import { LogOut, LoaderCircle } from 'lucide-react';
import { authClient } from '@/lib/auth-client';

export type AccountUser = { name: string; email: string };

export default function AccountMenu({ user, disabled }: { user: AccountUser; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { data, isPending, error: sessionError } = authClient.useSession();
  useEffect(() => {
    if (!isPending && !data && !sessionError) window.location.replace('/sign-in');
  }, [data, isPending, sessionError]);
  async function signOut() {
    setBusy(true); setError('');
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error();
      window.location.replace('/sign-in');
    } catch { setError('Could not sign out. Try again.'); setBusy(false); }
  }
  return <div className="account-section">
    <div className="sidebar-bottom">
      <span className="avatar">{user.name.trim().charAt(0).toUpperCase() || 'D'}</span>
      <div className="account-details"><strong>{user.name}</strong><small title={user.email}>{user.email}</small></div>
      <button className="icon-button" type="button" onClick={signOut} disabled={disabled || busy} aria-label="Sign out" title="Sign out">
        {busy ? <LoaderCircle className="spin" size={17} /> : <LogOut size={17} />}
      </button>
    </div>
    {error && <p className="account-error" role="alert">{error}</p>}
  </div>;
}
