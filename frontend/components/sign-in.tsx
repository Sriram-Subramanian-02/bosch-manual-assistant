'use client';

import { useState, type FormEvent } from 'react';
import { BookOpen, ArrowRight, LoaderCircle, MessageSquare, ShieldCheck } from 'lucide-react';
import { authClient } from '@/lib/auth-client';

export default function SignIn() {
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') || '').trim().toLowerCase();
    const password = String(form.get('password') || '');
    const name = String(form.get('name') || '').trim();
    if (registering && !name) { setError('Enter your name.'); return; }
    if (registering && password !== form.get('confirm-password')) {
      setError('Your passwords do not match.'); return;
    }
    setBusy(true); setError('');
    try {
      const result = registering
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password });
      if (result.error) {
        setError(['INVALID_ORIGIN', 'MISSING_OR_NULL_ORIGIN'].includes(result.error.code || '')
          ? 'This address is not allowed for sign-in. Open the app at its configured address.'
          : result.error.status === 429 ? 'Too many attempts. Please wait a minute and try again.'
          : result.error.status >= 500 ? 'Sign-in is temporarily unavailable. Please try again.'
          : registering ? 'Could not create your account. Check your details or try signing in.'
          : 'Email or password is incorrect.');
        setBusy(false); return;
      }
      window.location.replace('/');
    } catch { setError('Could not connect. Please try again.'); setBusy(false); }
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
        <h2 id="sign-in-title">{registering ? 'Make yourself at home.' : 'Welcome to your garage.'}</h2>
        <p>{registering ? 'Create an account to keep your car questions and answers together.' : 'Sign in to start a conversation or return to your saved answers.'}</p>
        <form className="auth-form" onSubmit={submit} key={registering ? 'register' : 'login'}>
          <fieldset disabled={busy}>
            {registering && <label htmlFor="auth-name">Name<input id="auth-name" name="name" autoComplete="name" maxLength={100} required /></label>}
            <label htmlFor="auth-email">Email address<input id="auth-email" name="email" type="email" autoComplete="email" maxLength={254} required /></label>
            <label htmlFor="auth-password">Password<input id="auth-password" name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 12 : undefined} maxLength={128} aria-describedby={registering ? 'password-hint' : undefined} required /></label>
            {registering && <>
              <p id="password-hint" className="password-hint">Use 12–128 characters. A memorable passphrase works well.</p>
              <label htmlFor="auth-confirm">Confirm password<input id="auth-confirm" name="confirm-password" type="password" autoComplete="new-password" maxLength={128} required /></label>
            </>}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="auth-submit" type="submit">
              {busy && <LoaderCircle className="spin" size={18} />}
              <span>{busy ? 'Please wait…' : registering ? 'Create account' : 'Sign in'}</span><ArrowRight size={17} />
            </button>
          </fieldset>
        </form>
        <p className="auth-switch">{registering ? 'Already have an account?' : 'New here?'} <button type="button" disabled={busy} onClick={() => { setRegistering(!registering); setError(''); }}>{registering ? 'Sign in instead' : 'Create an account'}</button></p>
        <p className="auth-privacy">Your conversations are private to your account.</p>
      </section>
    </div>
    <p className="auth-footer">Your car, understood.</p>
  </main>;
}
