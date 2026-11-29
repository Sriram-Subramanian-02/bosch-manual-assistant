'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, BookOpen, CarFront, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Gauge, History, ImagePlus, LoaderCircle, Menu, MessageSquare, Plus, ShieldCheck, Sparkles, Trash2, Wrench, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, Conversation, Manual, Message, Source } from '@/lib/types';
import CarArt from './car-art';

const starters = [
  { icon: Gauge, title: 'Find the right tyre pressure', text: 'What tyre pressure is recommended for normal and full loads?', tag: 'EVERYDAY ESSENTIALS' },
  { icon: CircleHelp, title: 'Decode a warning light', text: 'What should I do if the engine warning light comes on?', tag: 'DASHBOARD & CONTROLS' },
  { icon: Wrench, title: 'Keep maintenance on track', text: 'What routine maintenance checks should I do before a long drive?', tag: 'CARE & MAINTENANCE' },
  { icon: ShieldCheck, title: 'Get to know safety features', text: 'How do I use the child safety locks?', tag: 'SAFETY FIRST' },
];

export default function Companion() {
  const [manuals, setManuals] = useState<Manual[]>([]);
  const [threads, setThreads] = useState<Conversation[]>([]);
  const [manualId, setManualId] = useState('all');
  const [active, setActive] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [imageName, setImageName] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sidebar, setSidebar] = useState(false);
  const [library, setLibrary] = useState(false);
  const [source, setSource] = useState<Source | null>(null);
  const [pageFailed, setPageFailed] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lock = useRef(false);
  const combined = manualId === 'all';
  const allVehicles: Manual = { id: 'all', name: 'All vehicles', brand: '', category: 'Chat across all four manuals' };
  const manual = combined ? (manuals.length ? allVehicles : undefined) : manuals.find(m => m.id === manualId);
  const vehicleName = (id: string) => manuals.find(m => m.id === id)?.name || id;

  async function initialize() {
    setLoading(true); setError('');
    try {
      // Establish the signed session before issuing any parallel requests.
      setThreads(await api<Conversation[]>('conversations'));
      setManuals(await api<Manual[]>('manuals'));
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }
  useEffect(() => { void initialize(); }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, busy]);
  useEffect(() => { setPageFailed(false); setPageLoading(Boolean(source)); }, [source]);
  useEffect(() => {
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') { setSource(null); setLibrary(false); setSidebar(false); } }
    window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape);
  }, []);

  function newChat(id = manualId) {
    if (lock.current) return;
    setManualId(id); setActive(null); setMessages([]); setSource(null); setDraft(''); setImage(null); setError(''); setSidebar(false);
    textarea.current?.focus();
  }

  async function openThread(thread: Conversation) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const history = await api<Message[]>(`conversations/${thread.id}/messages`);
      setActive(thread.id); setManualId(thread.manual_id); setMessages(history); setImage(null); setDraft(''); setSource(null); setSidebar(false);
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }

  async function removeThread(thread: Conversation) {
    if (lock.current || !window.confirm('Delete this conversation and its history?')) return;
    try {
      await api(`conversations/${thread.id}`, { method: 'DELETE' });
      setThreads(t => t.filter(item => item.id !== thread.id));
      if (active === thread.id) newChat();
    } catch (e) { setError((e as Error).message); }
  }

  async function send(text = draft) {
    if (lock.current || loading || (!text.trim() && !image)) return;
    lock.current = true; setBusy(true); setError('');
    const attachment = image;
    const optimistic: Message = { id: 'pending-user', role: 'user', content: text.trim() || 'Explain this image', attachment: attachment ?? undefined, sources: [], images: [] };
    const before = messages;
    setMessages([...before, optimistic]); setDraft(''); setImage(null);
    try {
      let id = active;
      if (!id) {
        const thread = await api<Conversation>('conversations', { method: 'POST', body: JSON.stringify({ manual_id: manualId }) });
        id = thread.id; setActive(id); setThreads(t => [thread, ...t]);
      }
      const turn = await api<Message[]>(`conversations/${id}/messages`, { method: 'POST', body: JSON.stringify({ message: text.trim(), image: attachment }) });
      setMessages([...before, ...turn]);
      setThreads(current => current.map(t => t.id === id ? {
        ...t, title: t.title === 'New conversation' ? (text.trim() || 'Image question').slice(0, 65) : t.title,
        updated_at: new Date().toISOString(),
      } : t).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
    } catch (e) {
      setMessages(before); setDraft(text); setImage(attachment); setError((e as Error).message);
    } finally { lock.current = false; setBusy(false); textarea.current?.focus(); }
  }

  async function attach(selected?: File) {
    if (!selected) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(selected.type)) { setError('Choose a PNG, JPEG, or WebP image.'); return; }
    if (selected.size > 2 * 1024 * 1024) { setError('Choose an image smaller than 2 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => { setImage(reader.result as string); setImageName(selected.name); setError(''); };
    reader.onerror = () => setError('Could not open that image. Please try another file.');
    reader.readAsDataURL(selected);
  }

  return <div className="workspace">
    {sidebar && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setSidebar(false)} />}
    <aside className={`sidebar ${sidebar ? 'is-open' : ''}`}>
      <button className="brand" type="button" aria-label="Manual home" onClick={() => newChat('all')} disabled={busy}><span className="brand-mark"><BookOpen size={23} strokeWidth={2.3} /></span><span>manual<span className="brand-period">.</span></span></button>
      <p className="brand-subtitle">YOUR CAR, UNDERSTOOD.</p>
      <button className="new-chat" onClick={() => newChat()} disabled={busy}><Plus size={18} /> New conversation <span>↗</span></button>
      <div className="nav-label">YOUR GARAGE <span>04</span></div>
      <nav className="garage" aria-label="Choose your vehicle">
        {[...(manuals.length ? [allVehicles] : []), ...manuals].map(m => <button key={m.id} className={`garage-item ${manualId === m.id ? 'selected' : ''}`} onClick={() => newChat(m.id)} disabled={busy}>
          <CarFront size={21} /><span><strong>{m.name}</strong><small>{m.category}</small></span>{manualId === m.id && <span className="selected-dot" />}
        </button>)}
        {loading && <p className="nav-empty">Loading your manuals…</p>}
      </nav>
      <div className="nav-label recent-label">RECENT CONVERSATIONS <History size={13} /></div>
      <div className="thread-list">
        {threads.length === 0 && <p className="nav-empty">Your conversations will appear here.</p>}
        {threads.map(t => <div key={t.id} className={`thread-row ${active === t.id ? 'active' : ''}`}>
          <button className="thread" onClick={() => void openThread(t)} disabled={busy}><MessageSquare size={15} /><span>{t.title}</span></button>
          <button className="delete-thread" aria-label={`Delete ${t.title}`} onClick={() => void removeThread(t)} disabled={busy}><Trash2 size={13} /></button>
        </div>)}
      </div>
      <div className="sidebar-bottom"><span className="avatar">D</span><div><strong>Your driver’s space</strong><small>Your own conversation history</small></div><ShieldCheck size={17} /></div>
    </aside>

    <main className="main">
      <header className="topbar">
        <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setSidebar(true)}><Menu size={21} /></button>
        <div className="breadcrumb"><span>Owner’s companion</span><ChevronRight size={14} /><strong>{manual?.name || 'Your vehicle'}</strong><span className="vehicle-tag">MANUAL</span></div>
        <button className="library-button" aria-label="Manual library" onClick={() => setLibrary(true)}><BookOpen size={16} /> <span>Manual library</span><span className="count">4</span></button>
      </header>

      <div className={`chat-layout ${source ? 'has-source' : ''}`}>
        <div className="conversation">
          <div className="messages-scroll">
            {messages.length === 0 ? <div className="welcome">
              <div className="eyebrow"><span /> A LITTLE CLARITY. A BETTER DRIVE.</div>
              <div className="hero-heading"><h1>Know your car.<br /><span>Enjoy the drive.</span></h1><div className="hero-spark"><Sparkles size={30} strokeWidth={1.3} /></div></div>
              <p className="welcome-copy">From the everyday essentials to that mysterious dashboard light.<br className="desktop-break" /> Get clear answers, straight from your owner’s manual.</p>
              <div className="vehicle-card">
                <div className="vehicle-card-copy"><span className="overline">{combined ? 'YOUR COMPLETE GARAGE' : 'ON YOUR DRIVEWAY'}</span><h2>{manual?.name || 'Choose your vehicle'}</h2><p>{manual?.category || 'Your personal manual companion'}</p><span className="verified"><Check size={12} /> {combined ? 'Four owner’s manuals connected' : 'Owner’s manual connected'}</span></div>
                <CarArt /><span className="vehicle-card-number">{combined ? 'ALL 04' : `${String(manuals.findIndex(m => m.id === manualId) + 1).padStart(2, '0')} — 04`}</span>
              </div>
              <div className="suggestions-heading"><span>A good place to start</span><span>Or ask anything below <ArrowDown size={13} /></span></div>
              <div className="suggestions">{starters.map(({ icon: Icon, title, text, tag }) => <button key={title} onClick={() => void send(text)} disabled={busy || loading || !manual}>
                <span className="suggestion-icon"><Icon size={19} strokeWidth={1.6} /></span><span className="suggestion-tag">{tag}</span><strong>{title}</strong><ArrowRight size={16} className="suggestion-arrow" />
              </button>)}</div>
            </div> : <div className="message-list">
              <div className="conversation-label"><CarFront size={15} /> {manual?.name} <span>{combined ? 'ALL FOUR MANUALS' : 'OWNER’S MANUAL'}</span></div>
              {messages.map(message => <article key={message.id} className={`message ${message.role}`}>
                {message.role === 'assistant' && <div className="assistant-avatar"><BookOpen size={17} /></div>}
                <div className="message-content">
                  {message.role === 'assistant' && <div className="assistant-label">Manual <span>YOUR OWNER’S COMPANION</span></div>}
                  {message.attachment && <img className="uploaded-image" src={message.attachment} alt="Your uploaded image" />}
                  <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> }}>{message.content}</ReactMarkdown></div>
                  {message.sources.length > 0 && <div className="sources"><div className="sources-label"><BookOpen size={13} /> MANUAL SOURCES</div><div className="source-chips">{message.sources.map(s => <button key={s.id} onClick={() => setSource(s)}><span>{s.id}</span> {s.car} · Page {s.page + 1}<ArrowRight size={12} /></button>)}</div></div>}
                  {message.images.length > 0 && <div className="illustrations">{message.images.map(im => <button key={im.id} onClick={() => setSource({ id: 0, manual_id: im.manual_id, car: im.car || vehicleName(im.manual_id), page: im.page, excerpt: '' })} aria-label={`View ${im.car || vehicleName(im.manual_id)} illustration on page ${im.page + 1}`}><img src={`/api/images/${encodeURIComponent(im.id)}`} alt={`${im.car || vehicleName(im.manual_id)} manual illustration, page ${im.page + 1}`} loading="lazy" /><span>{im.car || vehicleName(im.manual_id)} · Page {im.page + 1} <ArrowRight size={12} /></span></button>)}</div>}
                </div>
              </article>)}
              {busy && <div className="thinking" role="status"><span className="assistant-avatar"><BookOpen size={17} /></span><LoaderCircle size={16} className="spin" /> Checking {combined ? 'all four manuals' : 'your owner’s manual'}…</div>}
            </div>}
            <div ref={bottom} />
          </div>

          <div className="composer-area">
            {error && <div className="error-banner" role="alert"><span>{error}</span>{!manuals.length && <button onClick={() => void initialize()}>Retry</button>}<button aria-label="Dismiss error" onClick={() => setError('')}><X size={15} /></button></div>}
            <form className="composer" onSubmit={event => { event.preventDefault(); void send(); }}>
              {image && <div className="attachment-preview"><img src={image} alt="Image ready to send" /><span>{imageName || 'Attached image'}</span><button type="button" aria-label="Remove attachment" onClick={() => setImage(null)}><X size={15} /></button></div>}
              <textarea ref={textarea} aria-label="Your question" placeholder={combined ? 'Ask about any vehicle, or compare all four…' : `What would you like to know about your ${manual?.name.split(' ').slice(1).join(' ') || 'car'}?`} value={draft} onChange={e => setDraft(e.target.value)} maxLength={4000} rows={2} disabled={busy || loading} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
              <div className="composer-actions"><input ref={file} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload an image" hidden onChange={e => { void attach(e.target.files?.[0]); e.target.value = ''; }} /><button type="button" className="attach-button" onClick={() => file.current?.click()} disabled={busy || loading}><ImagePlus size={17} /><span>Attach an image</span></button><span className="composer-hint">Shift + Enter for a new line</span><button className="send-button" type="submit" aria-label="Send question" disabled={busy || loading || !manual || (!draft.trim() && !image)}>{busy ? <LoaderCircle size={19} className="spin" /> : <ArrowUp size={21} />}</button></div>
            </form>
            <p className="composer-note"><ShieldCheck size={12} /> Grounded in your manual. Always follow the guidance in your vehicle’s handbook.</p>
          </div>
        </div>

        {source && <aside className="reference-panel" aria-label="Reference page"><div className="reference-header"><div><span className="overline">STRAIGHT FROM THE SOURCE</span><h3>Owner’s manual</h3></div><button className="icon-button" aria-label="Close reference" onClick={() => setSource(null)}><X size={19} /></button></div><div className="reference-car"><CarFront size={16} />{source.car}</div><div className="reference-toolbar"><button className="icon-button" aria-label="Previous page" disabled={source.page === 0} onClick={() => setSource({ ...source, page: source.page - 1 })}><ChevronLeft size={17} /></button><span>PDF page <strong>{source.page + 1}</strong></span><button className="icon-button" aria-label="Next page" onClick={() => setSource({ ...source, page: source.page + 1 })}><ChevronRight size={17} /></button></div><div className="page-view">{pageLoading && <div className="page-loading"><LoaderCircle size={24} className="spin" /><span>Opening the manual…</span></div>}{pageFailed ? <div className="page-error">This page is unavailable. Try the previous page.</div> : <img key={`${source.manual_id}-${source.page}`} src={`/api/manuals/${source.manual_id}/pages/${source.page}`} alt={`${source.car} owner’s manual, PDF page ${source.page + 1}`} onLoad={() => setPageLoading(false)} onError={() => { setPageLoading(false); setPageFailed(true); }} />}</div><p className="reference-note">PDF page numbers may differ from the numbers printed in your handbook.</p></aside>}
      </div>
    </main>

    {library && <div className="modal-backdrop" onClick={() => setLibrary(false)}><section className="library-modal" role="dialog" aria-modal="true" aria-labelledby="library-title" onClick={e => e.stopPropagation()}><button className="modal-close icon-button" aria-label="Close library" onClick={() => setLibrary(false)}><X size={20} /></button><span className="eyebrow">THE GLOVEBOX, REIMAGINED</span><h2 id="library-title">Your manual library.</h2><p>Four vehicles. The original handbooks.<br />Everything you need for a more confident drive.</p><div className="library-grid">{manuals.map((m, index) => <button key={m.id} onClick={() => { setSource({ id: 0, manual_id: m.id, car: m.name, page: 0, excerpt: '' }); setLibrary(false); }}><span className="book-number">0{index + 1}</span><BookOpen size={28} strokeWidth={1.4} /><strong>{m.name}</strong><small>{m.category}</small><span className="book-open">Open handbook <ArrowRight size={14} /></span></button>)}</div></section></div>}
  </div>;
}
