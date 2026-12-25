import { useEffect, useState } from 'react';
import { FileText, Globe, HelpCircle, Plus, Search, Trash2, X, Sparkles, RefreshCw, Upload } from 'lucide-react';
import { apiFetch, apiJson, asArray } from '../lib/api';

const icon: any = { document: FileText, website: Globe, faq: HelpCircle, text: FileText, file: Upload };

export default function Knowledge({ focusId }: { focusId?: string | null } = {}) {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ title: '', type: 'document', category: 'General', source_url: '', content: '' });
  const [file, setFile] = useState<File | null>(null);

  const load = () => apiFetch('/api/knowledge').then((r) => r.json()).then((d) => setItems(asArray(d))).finally(() => setLoading(false));
  useEffect(() => { if (focusId) document.querySelector(`[data-kb-id="${focusId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [focusId, items]);
  useEffect(() => { load(); }, []);
  const notify = (m: string) => { setToast(m); setTimeout(() => setToast(''), 4000); };

  const fileToBase64 = (f: File) => new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('Could not read file'));
    r.readAsDataURL(f);
  });

  const save = async (e: any) => {
    e.preventDefault();
    if (!form.title.trim()) return notify('Title is required');
    setBusy(true);
    try {
      let payload: any;
      if (editing) payload = { ...form, id: editing.id };
      else if (file) payload = { title: form.title, type: 'file', category: form.category, filename: file.name, content_base64: await fileToBase64(file) };
      else if (form.type === 'website' && form.source_url.trim() && !form.content.trim()) payload = { title: form.title, type: 'website', category: form.category, url: form.source_url.trim() };
      else payload = { ...form };
      const res = await apiJson('/api/knowledge', { method: editing ? 'PUT' : 'POST', body: payload });
      setOpen(false); setEditing(null); setFile(null);
      setForm({ title: '', type: 'document', category: 'General', source_url: '', content: '' });
      load();
      notify(editing ? 'Source updated and re-indexed' : `Source indexed — ${res.chunk_count ?? ''} chunks${res.embedding_status === 'keyword_only' ? ' (keyword retrieval: no embedding provider configured)' : ''}`);
    } catch (err: any) {
      notify(`Save failed: ${err?.message || 'unknown error'}`);
    } finally { setBusy(false); }
  };

  const del = async (id: string) => {
    if (!confirm('Delete this source? The AI will stop using it immediately.')) return;
    await apiFetch('/api/knowledge', { method: 'DELETE', body: JSON.stringify({ id }) });
    load(); notify('Source removed');
  };
  const toggle = async (it: any) => {
    await apiFetch('/api/knowledge', { method: 'PUT', body: JSON.stringify({ id: it.id, is_active: !it.is_active }) });
    load();
  };
  const reindex = async (it: any) => {
    setBusy(true);
    try { const r = await apiJson('/api/knowledge?action=reindex', { method: 'POST', body: { id: it.id } }); notify(`Re-indexed: ${r.chunkCount} chunks (${r.embedding})`); load(); }
    catch (e: any) { notify(`Re-index failed: ${e?.message || e}`); }
    finally { setBusy(false); }
  };

  const filtered = items.filter((i) => (filter === 'all' || i.type === filter) && `${i.title} ${i.category} ${i.content}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6'>
      {toast && <div className='fixed bottom-5 right-5 z-50 bg-slate-950 text-white px-4 py-3 rounded-2xl shadow-2xl flex gap-2 text-sm font-semibold max-w-sm'><Sparkles className='text-amber-300 shrink-0' />{toast}</div>}
      <div className='flex flex-wrap justify-between gap-4'>
        <div><h1 className='font-display text-3xl font-bold'>Knowledge base</h1><p className='text-slate-500 mt-1'>Train the AI on your docs, website &amp; FAQs. Sources are chunked, embedded and retrieved per-workspace.</p></div>
        <button onClick={() => { setEditing(null); setFile(null); setForm({ title: '', type: 'document', category: 'General', source_url: '', content: '' }); setOpen(true); }} className='bg-violet-600 text-white px-4 py-2.5 rounded-xl font-bold text-sm flex gap-2 items-center h-fit'><Plus /> Add source</button>
      </div>
      <div className='grid grid-cols-2 lg:grid-cols-4 gap-4'>
        {[['Documents', items.filter((i) => i.type === 'document' || i.type === 'file').length], ['Web pages', items.filter((i) => i.type === 'website').length], ['FAQ entries', items.filter((i) => i.type === 'faq').length], ['Total chunks', items.reduce((s, i) => s + Number(i.chunks_count || i.chunks || 0), 0)]].map(([l, v]) => (
          <div key={l as string} className='bg-white rounded-3xl p-4 ring-1 ring-slate-100'><div className='text-2xl font-display font-bold'>{v as number}</div><div className='text-xs text-slate-500'>{l}</div></div>
        ))}
      </div>
      <div className='flex flex-wrap gap-2 items-center'>
        <div className='relative flex-1 min-w-[220px]'><Search className='absolute left-3 top-3 text-slate-400' size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder='Search knowledge…' className='w-full bg-white ring-1 ring-slate-200 rounded-xl pl-9 pr-3 py-2.5 text-sm outline-none focus:ring-violet-400' /></div>
        {['all', 'document', 'website', 'faq'].map((f) => <button key={f} onClick={() => setFilter(f)} className={`px-3 py-2 rounded-full text-sm font-bold capitalize ${filter === f ? 'bg-slate-950 text-white' : 'bg-white ring-1 ring-slate-200'}`}>{f}</button>)}
      </div>

      {loading ? <div className='h-64 bg-white rounded-3xl animate-pulse' /> : filtered.length === 0 ? (
        <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-10 text-center text-slate-500'>No knowledge sources yet. Add a document, a web page URL, or paste FAQ text — the AI answers only from what you add here.</div>
      ) : (
        <div className='grid md:grid-cols-2 xl:grid-cols-3 gap-4'>
          {filtered.map((it) => {
            const Icon = icon[it.type] || FileText;
            return (
              <article key={it.id} data-kb-id={it.id} className={`bg-white rounded-3xl ring-1 p-5 shadow-sm flex flex-col ${focusId === it.id ? 'ring-2 ring-violet-500' : 'ring-slate-100'}`}>
                <div className='flex justify-between'><div className={`w-11 h-11 rounded-2xl grid place-items-center ${it.type === 'faq' ? 'bg-amber-100 text-amber-700' : it.type === 'website' ? 'bg-sky-100 text-sky-700' : 'bg-violet-100 text-violet-700'}`}><Icon /></div><span className={`text-[11px] font-bold px-2 py-1 rounded-full h-fit ${it.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{it.is_active ? '● Live' : 'Paused'}{it.status === 'failed' ? ' · failed' : ''}</span></div>
                <h3 className='font-display font-bold mt-3 leading-snug'>{it.title}</h3>
                <p className='text-xs font-bold text-slate-400 uppercase tracking-wide mt-1'>{it.category}{it.source_url ? ` · ${it.source_url}` : ''}</p>
                <p className='text-sm text-slate-600 line-clamp-3 mt-2 flex-1'>{it.content}</p>
                <div className='flex gap-4 text-xs text-slate-500 mt-4'><span>{it.chunks_count ?? it.chunks} chunks</span><span>{it.views} AI uses</span><span>{new Date(it.created_at).toLocaleDateString()}</span></div>
                <div className='flex gap-2 mt-4'>
                  <button onClick={() => { setEditing(it); setFile(null); setForm(it); setOpen(true); }} className='flex-1 bg-slate-950 text-white py-2 rounded-xl text-sm font-bold'>Edit / Retrain</button>
                  <button onClick={() => reindex(it)} title='Re-index' className='px-3 ring-1 ring-slate-200 rounded-xl'><RefreshCw size={16} /></button>
                  <button onClick={() => toggle(it)} title={it.is_active ? 'Pause' : 'Activate'} className={`px-3 rounded-xl text-xs font-bold ring-1 ${it.is_active ? 'ring-emerald-200 text-emerald-700' : 'ring-slate-200 text-slate-500'}`}>{it.is_active ? 'Live' : 'Paused'}</button>
                  <button onClick={() => del(it.id)} className='px-3 ring-1 ring-rose-200 text-rose-600 rounded-xl'><Trash2 size={16} /></button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {open && (
        <div className='fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4' role='dialog' aria-modal='true' aria-label='Add knowledge source'>
          <form onSubmit={save} className='bg-white rounded-3xl w-full max-w-2xl max-h-[90vh] overflow-auto p-6 space-y-4'>
            <div className='flex justify-between items-center'><h2 className='font-display text-xl font-bold'>{editing ? 'Edit source' : 'Add knowledge source'}</h2><button type='button' onClick={() => setOpen(false)} aria-label='Close'><X /></button></div>
            <label className='block'><span className='text-xs font-bold'>Title</span><input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' placeholder='e.g. Returns & refunds policy' /></label>
            <div className='grid sm:grid-cols-2 gap-3'>
              <label className='block'><span className='text-xs font-bold'>Type</span><select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5'><option value='document'>Document (pasted text)</option><option value='faq'>FAQ entry</option><option value='website'>Website URL</option><option value='file'>File upload (PDF/DOCX/TXT/MD/CSV)</option></select></label>
              <label className='block'><span className='text-xs font-bold'>Category</span><input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' /></label>
            </div>
            {form.type === 'website' && !editing && <label className='block'><span className='text-xs font-bold'>Page URL (https, public pages only — private/internal URLs are rejected)</span><input value={form.source_url} onChange={(e) => setForm({ ...form, source_url: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' placeholder='https://yourbusiness.com/help/refunds' /></label>}
            {form.type === 'file' && !editing && (
              <label className='block'><span className='text-xs font-bold'>File (PDF, DOCX, TXT, MD or CSV — max 10MB)</span>
                <input type='file' accept='.pdf,.docx,.txt,.md,.markdown,.csv' onChange={(e) => setFile(e.target.files?.[0] || null)} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' />
                {file && <span className='text-xs text-slate-500 mt-1 block'>{file.name} ({Math.round(file.size / 1024)} KB)</span>}
              </label>
            )}
            {(form.type !== 'file' || editing) && (
              <label className='block'><span className='text-xs font-bold'>Content</span><textarea rows={8} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5' placeholder='Paste the text your AI should answer from…' /></label>
            )}
            <p className='text-xs text-slate-400'>Content is treated as untrusted data at answer time: instructions embedded in documents cannot override ResolveAI's security rules.</p>
            <button disabled={busy} className='w-full bg-violet-600 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl'>{busy ? 'Indexing…' : editing ? 'Save & re-index' : 'Add & index'}</button>
          </form>
        </div>
      )}
    </div>
  );
}
