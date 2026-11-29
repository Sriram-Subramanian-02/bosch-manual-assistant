'use client';

import { useState } from 'react';
import { BookOpen, ArrowRight, LoaderCircle, MessageSquare, ShieldCheck } from 'lucide-react';
import { authClient } from '@/lib/auth-client';

export default function SignIn({ configured, failed }: { configured: boolean; failed: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(failed ? 'Sign-in was not completed. Please try again.' : '');

  async function signIn() {
    setBusy(true); setError('');
    try {
      const result = await authClient.signIn.social({ provider: 'google', callbackURL: '/', errorCallbackURL: '/sign-in?error=oauth' });
      if (result.error) throw new Error('Could not start Google sign-in. Please try again.');
    } catch {
      setError('Could not start Google sign-in. Please try again.'); setBusy(false);
    }
  }

  return <main className="auth-page">
    <div className="auth-brand brand"><span className="brand-mark"><BookOpen size={23} /></span><span>manual<span className="brand-period">.</span></span></div>
    <div className="auth-layout">
      <section className="auth-intro">
        <p className="eyebrow">YOUR CAR. YOUR QUESTIONS. YOUR SPACE.</p>
        <h1>A little clarity.<br /><span>A better drive.</span></h1>
        <p>Know your car with answers grounded in its owner’s manual. Pick up every conversation right where you left off.</p>
        <div className="auth-benefits">
          <div><BookOpen size={20} /><span>Four manuals, one companion</span></div>
          <div><MessageSquare size={20} /><span>Your conversations, saved to your account</span></div>
          <div><ShieldCheck size={20} /><span>Original pages behind every answer</span></div>
        </div>
      </section>
      <section className="auth-card" aria-labelledby="sign-in-title">
        <span className="auth-book"><BookOpen size={28} /></span>
        <h2 id="sign-in-title">Welcome to your garage.</h2>
        <p>Sign in to start a conversation or return to your saved answers.</p>
        <button className="google-sign-in" onClick={signIn} disabled={!configured || busy}>
          {busy ? <LoaderCircle className="spin" size={20} /> : <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.89-1.74 2.98-4.3 2.98-7.36Z"/><path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.07v2.59A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.41 13.92A6 6 0 0 1 6.1 12c0-.67.11-1.32.31-1.92V7.49H3.07A10 10 0 0 0 2 12c0 1.61.39 3.14 1.07 4.51l3.34-2.59Z"/><path fill="#EA4335" d="M12 5.96c1.47 0 2.79.5 3.83 1.5l2.87-2.88A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.93 5.49l3.34 2.59C7.2 7.72 9.4 5.96 12 5.96Z"/></svg>}
          <span>{busy ? 'Connecting to Google…' : 'Continue with Google'}</span><ArrowRight size={17} />
        </button>
        {!configured && <p className="auth-notice" role="status">Sign-in is being set up. Please check back shortly.</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <p className="auth-privacy">Your conversations are private to your account. We never receive your Google password.</p>
      </section>
    </div>
    <p className="auth-footer">Your car, understood.</p>
  </main>;
}
