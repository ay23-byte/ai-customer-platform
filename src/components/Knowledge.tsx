import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Globe, HelpCircle, Plus, RefreshCw, Search, Sparkles, Trash2, Upload } from 'lucide-react';
import { apiJson, asArray } from '../lib/api';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, Input, Modal, Pagination, Select, Textarea } from './ui';
import { toast, toastError } from '../lib/toast';
import { validateKnowledgeFile, fileToBase64 } from '../lib/knowledge';
import { useDebouncedValue } from '../lib/hooks';

const icon: Record<string, any> = { document: FileText, website: Globe, faq: HelpCircle, text: FileText, file: Upload };
const PAGE_SIZE = 30;
const TYPE_FILTERS = ['all', 'document', 'website', 'faq', 'text', 'file'];

export default function Knowledge({ focusId }: { focusId?: string | null } = {}) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [type, setType] = useState('all');
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const debouncedQ = useDebouncedValue(q, 350);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({ title: '', type: 'document', category: 'General', source_url: '', content: '' });
  const [file, setFile] = useState<File | null>(null);
  const [formError, setFormError] = useState('');
  const [existingId, setExistingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<any>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) });
    if (type !== 'all') params.set('type', type);
    if (debouncedQ.trim()) params.set('q', debouncedQ.trim());
    return apiJson<any>(`/api/knowledge?${params}`)
      .then((d) => {
        if (seq !== seqRef.current) return;
        setItems(asArray(d));
        setTotal(Number(d?.total ?? asArray(d).length));
      })
      .catch((e) => {
        if (seq !== seqRef.current) return;
        setError(e instanceof Error ? e.message : 'Could not load knowledge sources');
      })
      .finally(() => { if (seq === seqRef.current) setLoading(false); });
  }, [page, type, debouncedQ]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (focusId && items.some((i) => i.id === focusId)) {
      document.querySelector(`[data-kb-id="${focusId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusId, items]);

  const categories = Array.from(new Set(items.map((i) => i.category).filter(Boolean))).sort();
  const visible = category ? items.filter((i) => i.category === category) : items;

  const openAdd = () => {
    setEditing(null); setFile(null); setFormError(''); setExistingId(null);
    setForm({ title: '', type: 'document', category: 'General', source_url: '', content: '' });
    setOpen(true);
  };
  const openEdit = (it: any) => {
    setEditing(it); setFile(null); setFormError(''); setExistingId(null);
    setForm({ title: it.title || '', type: it.type || 'document', category: it.category || 'General', source_url: it.source_url || '', content: it.content || '' });
    setOpen(true);
  };

  const pickFile = (f: File | null) => {
    setFormError('');
    if (!f) { setFile(null); return; }
    const err = validateKnowledgeFile(f);
    if (err) { setFormError(err); return; }
    setFile(f);
    if (!form.title.trim()) setForm({ ...form, title: f.name.replace(/\.[^.]+$/, '') });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(''); setExistingId(null);
    if (!form.title.trim()) { setFormError('Title is required.'); return; }
    setBusy(true);
    try {
      let payload: any;
      if (editing) payload = { ...form, id: editing.id };
      else if (file) payload = { title: form.title, type: 'file', category: form.category, filename: file.name, content_base64: await fileToBase64(file) };
      else if (form.type === 'website' && form.source_url.trim() && !form.content.trim()) payload = { title: form.title, type: 'website', category: form.category, url: form.source_url.trim() };
      else payload = { ...form };
      const res = await apiJson<any>('/api/knowledge', { method: editing ? 'PUT' : 'POST', body: payload });
      setOpen(false);
      if (res?.indexing === 'queued') toast('Indexing queued — large document processing in the background; the status badge will update when it finishes.');
      else toast(editing ? 'Source updated and re-indexed' : `Source indexed — ${res.chunk_count ?? ''} chunks${res.embedding_status === 'keyword_only' ? ' (keyword retrieval: no embedding provider configured)' : ''}`);
      load();
    } catch (err: any) {
      // FIX (03.8): keep the modal (and typed content) open on failure.
      // Duplicate content → 409 with the existing source id from the server.
      if (err?.code === 'duplicate_content') {
        setFormError(err.message || 'Identical content already exists.');
        setExistingId(err?.details?.existing_id || null);
      } else {
        setFormError(err?.message || 'Save failed');
      }
    } finally { setBusy(false); }
  };

  const toggle = async (it: any) => {
    setBusyId(it.id);
    try {
      await apiJson('/api/knowledge', { method: 'PUT', body: { id: it.id, is_active: !it.is_active } });
      toast(it.is_active ? 'Source paused — the AI will stop using it' : 'Source is live again');
      load();
    } catch (e) { toastError(e, 'Could not change source status'); }
    finally { setBusyId(null); }
  };

  const reindex = async (it: any) => {
    setBusyId(it.id);
    try {
      const r = await apiJson<any>('/api/knowledge?action=reindex', { method: 'POST', body: { id: it.id } });
      toast(`Re-indexed: ${r.chunkCount} chunks (${r.embedding})`);
      load();
    } catch (e) { toastError(e, 'Re-index failed'); }
    finally { setBusyId(null); }
  };

  const del = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await apiJson('/api/knowledge', { method: 'DELETE', body: { id: deleting.id } });
      toast('Source removed');
      setDeleting(null);
      load();
    } catch (e) { toastError(e, 'Delete failed'); }
    finally { setBusy(false); }
  };

  const statusBadge = (it: any) => {
    if (it.status === 'processing') return <Badge tone='amber'>Processing…</Badge>;
    if (it.status === 'failed') return <Badge tone='rose' title={it.metadata?.error || 'Indexing failed'}>Indexing failed</Badge>;
    const emb = it.metadata?.embedding;
    if (emb === 'keyword_only') return <Badge tone='amber' title='No embedding provider is configured; retrieval falls back to keyword matching'>Keyword-only retrieval</Badge>;
    return <Badge tone='emerald'>Embedded · ready</Badge>;
  };

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[1400px] mx-auto space-y-6'>
      <div className='flex flex-wrap justify-between gap-4 items-start'>
        <div>
          <h1 className='font-display text-2xl sm:text-3xl font-bold'>Knowledge base</h1>
          <p className='text-slate-500 mt-1'>Train the AI on your docs, website &amp; FAQs. Sources are chunked, embedded and retrieved per-workspace.</p>
        </div>
        <Button onClick={openAdd}><Plus size={16} /> Add source</Button>
      </div>

      <div className='grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4'>
        {[['Total sources', total], ['Web pages (page)', items.filter((i) => i.type === 'website').length], ['FAQ entries (page)', items.filter((i) => i.type === 'faq').length], ['Chunks (page)', items.reduce((s, i) => s + Number(i.chunks_count || i.chunks || 0), 0)]].map(([l, v]) => (
          <div key={l as string} className='bg-white rounded-3xl p-4 ring-1 ring-slate-100 shadow-sm'><div className='text-2xl font-display font-bold'>{v as number}</div><div className='text-xs text-slate-500'>{l}</div></div>
        ))}
      </div>

      <div className='flex flex-wrap gap-2 items-center'>
        <div className='relative flex-1 min-w-[200px]'>
          <Search className='absolute left-3 top-3 text-slate-400' size={18} aria-hidden='true' />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); setLoading(true); }} placeholder='Search knowledge titles…' aria-label='Search knowledge' type='search' className='!mt-0 pl-9' />
        </div>
        {TYPE_FILTERS.map((f) => (
          <button key={f} onClick={() => { setType(f); setPage(1); setLoading(true); }} aria-pressed={type === f} className={`px-3 py-2 rounded-full text-sm font-bold capitalize ${type === f ? 'bg-slate-950 text-white' : 'bg-white ring-1 ring-slate-200'}`}>{f === 'all' ? 'All' : f}</button>
        ))}
        <Select value={category} onChange={(e) => setCategory(e.target.value)} aria-label='Filter by category (current page)' className='!w-auto mt-0'>
          <option value=''>All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
      </div>

      {loading ? (
        <div className='grid md:grid-cols-2 xl:grid-cols-3 gap-4' aria-busy='true'>{[0, 1, 2].map((i) => <div key={i} className='h-56 bg-white rounded-3xl ring-1 ring-slate-100 animate-pulse' />)}</div>
      ) : error ? (
        <ErrorState message={error} onRetry={() => { setLoading(true); setError(''); load(); }} />
      ) : visible.length === 0 ? (
        <EmptyState icon={<Sparkles size={40} />} title={q || type !== 'all' || category ? 'No sources match these filters' : 'No knowledge sources yet'}
          description={q || type !== 'all' || category ? 'Try a different search or filter.' : 'Add a document, a web page URL, or paste FAQ text — the AI answers only from what you add here.'}
          action={!(q || type !== 'all' || category) ? <Button onClick={openAdd}><Plus size={15} /> Add your first source</Button> : undefined} />
      ) : (
        <div className='grid md:grid-cols-2 xl:grid-cols-3 gap-4'>
          {visible.map((it) => {
            const Icon = icon[it.type] || FileText;
            const isBusy = busyId === it.id;
            return (
              <article key={it.id} data-kb-id={it.id} className={`bg-white rounded-3xl ring-1 p-5 shadow-sm flex flex-col ${focusId === it.id ? 'ring-2 ring-violet-500' : 'ring-slate-100'}`}>
                <div className='flex justify-between items-start gap-2'>
                  <div className={`w-11 h-11 rounded-2xl grid place-items-center shrink-0 ${it.type === 'faq' ? 'bg-amber-100 text-amber-700' : it.type === 'website' ? 'bg-sky-100 text-sky-700' : 'bg-violet-100 text-violet-700'}`}><Icon /></div>
                  <div className='flex flex-col items-end gap-1'>
                    <Badge tone={it.is_active ? 'emerald' : 'slate'}>{it.is_active ? '● Live' : 'Paused'}</Badge>
                    {statusBadge(it)}
                  </div>
                </div>
                <h3 className='font-display font-bold mt-3 leading-snug'>{it.title}</h3>
                <p className='text-xs font-bold text-slate-400 uppercase tracking-wide mt-1'>{it.category}{it.source_url ? ` · ` : ''}{it.source_url ? <span className='normal-case font-semibold break-all'>{it.source_url}</span> : ''}</p>
                {it.status === 'failed' && it.metadata?.error && <p role='alert' className='text-xs font-semibold text-rose-700 bg-rose-50 ring-1 ring-rose-200 rounded-xl px-3 py-2 mt-2 break-words'>Indexing failed: {it.metadata.error}</p>}
                <p className={`text-sm text-slate-600 mt-2 flex-1 ${previewId === it.id ? 'whitespace-pre-wrap break-words' : 'line-clamp-3'}`}>{it.content || '(no text content)'}</p>
                <button onClick={() => setPreviewId(previewId === it.id ? null : it.id)} className='self-start text-xs font-bold text-violet-700 hover:underline mt-1' aria-expanded={previewId === it.id}>
                  {previewId === it.id ? 'Hide preview' : 'Preview content'}
                </button>
                <div className='flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 mt-3'>
                  <span>{it.chunks_count ?? it.chunks ?? 0} chunks</span>
                  <span>{it.views ?? 0} AI uses</span>
                  <span>{it.created_at ? new Date(it.created_at).toLocaleDateString() : ''}</span>
                </div>
                <div className='flex gap-2 mt-4'>
                  <Button variant='dark' size='sm' className='flex-1' onClick={() => openEdit(it)} disabled={isBusy}>Edit / Retrain</Button>
                  <Button variant='secondary' size='sm' onClick={() => reindex(it)} disabled={isBusy} aria-label={`Re-index ${it.title}`} title='Re-index'><RefreshCw size={15} className={isBusy ? 'animate-spin' : ''} /></Button>
                  <Button variant='secondary' size='sm' onClick={() => toggle(it)} disabled={isBusy} aria-label={it.is_active ? `Pause ${it.title}` : `Activate ${it.title}`}>{it.is_active ? 'Pause' : 'Activate'}</Button>
                  <Button variant='dangerOutline' size='sm' onClick={() => setDeleting(it)} disabled={isBusy} aria-label={`Delete ${it.title}`} className='px-2.5'><Trash2 size={15} /></Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => { setPage(p); setLoading(true); }} />

      <Modal open={open} onClose={() => setOpen(false)} title={editing ? 'Edit source' : 'Add knowledge source'} wide>
        <form onSubmit={save} className='space-y-4'>
          {formError && (
            <div role='alert' className='text-sm font-semibold text-rose-700 bg-rose-50 ring-1 ring-rose-200 rounded-xl px-4 py-3 flex flex-wrap items-center gap-2'>
              <span className='flex-1'>{formError}</span>
              {existingId && <Button type='button' variant='secondary' size='sm' onClick={() => { setOpen(false); document.querySelector(`[data-kb-id="${existingId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>View existing source</Button>}
            </div>
          )}
          <Field label='Title' required>
            <Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder='e.g. Returns & refunds policy' maxLength={300} />
          </Field>
          <div className='grid sm:grid-cols-2 gap-3'>
            <Field label='Type'>
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className='capitalize'>
                <option value='document'>Document (paste text)</option>
                <option value='faq'>FAQ</option>
                <option value='website'>Website URL</option>
                <option value='text'>Manual text</option>
                <option value='file'>File upload</option>
              </Select>
            </Field>
            <Field label='Category'>
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder='General' maxLength={120} />
            </Field>
          </div>

          {!editing && (form.type === 'file' || form.type === 'document') && (
            <div>
              <span className='text-xs font-bold text-slate-700'>File (PDF, DOCX, TXT, MD, CSV — max 10MB)</span>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0] || null); }}
                className={`mt-1 rounded-2xl border-2 border-dashed p-5 text-center transition ${dragOver ? 'border-violet-500 bg-violet-50' : 'border-slate-200 bg-slate-50'}`}
              >
                <Upload className='mx-auto text-slate-400' size={22} aria-hidden='true' />
                <p className='text-sm text-slate-600 mt-1'>Drag &amp; drop a file here, or</p>
                <Button type='button' variant='secondary' size='sm' className='mt-2' onClick={() => fileInputRef.current?.click()}>Choose file</Button>
                <input ref={fileInputRef} type='file' accept='.pdf,.docx,.txt,.md,.csv' className='sr-only' aria-label='Choose knowledge file'
                  onChange={(e) => pickFile(e.target.files?.[0] || null)} />
                {file ? (
                  <p className='mt-3 text-sm font-semibold text-slate-800 flex items-center justify-center gap-2 flex-wrap'>
                    <FileText size={15} className='text-violet-600' /> {file.name} <span className='text-slate-400 font-normal'>({(file.size / 1024).toFixed(0)} KB)</span>
                    <button type='button' onClick={() => setFile(null)} aria-label='Remove selected file' className='text-rose-600 hover:underline text-xs font-bold'>Remove</button>
                  </p>
                ) : <p className='text-xs text-slate-400 mt-2'>Selecting a file overrides the pasted text below. The server re-validates type and size.</p>}
              </div>
            </div>
          )}

          {form.type === 'website' && !file && (
            <Field label='Page URL' hint='We fetch and index the page text server-side (max 2MB page).'>
              <Input value={form.source_url} onChange={(e) => setForm({ ...form, source_url: e.target.value })} placeholder='https://yourbusiness.com/pricing' type='url' />
            </Field>
          )}
          {!file && (
            <Field label={form.type === 'faq' ? 'FAQ content (question + answer text)' : 'Content'}>
              <Textarea rows={6} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder={form.type === 'faq' ? 'Q: Do you ship internationally?\nA: Yes, to 40+ countries…' : 'Paste the document text the AI should learn from…'} maxLength={200000} />
            </Field>
          )}
          <div className='flex justify-end gap-2 pt-1'>
            <Button type='button' variant='secondary' onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button type='submit' loading={busy}><Sparkles size={15} /> {editing ? 'Save & re-index' : 'Add & index'}</Button>
          </div>
          <p className='text-[11px] text-slate-400'>Indexing runs on the server right after save; a source only shows “ready” once chunks were actually created.</p>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={del}
        title='Delete this source?'
        body={<>“{deleting?.title}” will be removed and the AI stops using it immediately.</>}
        confirmLabel='Delete source'
        danger
        busy={busy}
      />
    </div>
  );
}
