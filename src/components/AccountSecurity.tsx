import { useEffect, useState } from 'react';
import { Download, Trash2, LogOut, Lock } from 'lucide-react';
import { Button, ConfirmDialog, Toggle } from './ui';
import { useAuth } from '../lib/auth-state';
import { apiFetch, apiJson } from '../lib/api';

export default function AccountSecurity() {
  const auth = useAuth();
  const [profile, setProfile] = useState<any>(null);
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [weeklyDigest, setWeeklyDigest] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    apiJson('/api/me').then((d: any) => {
      setProfile(d.profile || null);
      setDisplayName(d.profile?.display_name || '');
      setAvatarUrl(d.profile?.avatar_url || '');
      setEmailNotifications(d.profile?.preferences?.email_notifications !== false);
      setWeeklyDigest(d.profile?.preferences?.weekly_digest === true);
      setLoaded(true);
    }).catch((e: any) => setLoadError(e?.message || 'Could not load your profile'));
  }, []);
  const initials = (displayName.trim() || profile?.email || auth.user?.email || '?').replace(/^\s+/, '').split(/\s+/).map((x: string) => x[0]).join('').slice(0, 2).toUpperCase();
  const saveProfile = async (e: any) => {
    e.preventDefault();
    if (!loaded) { setError('Profile has not loaded yet — saving now would overwrite your saved preferences with defaults.'); return; }
    setBusy('profile'); setError(''); setNotice('');
    try {
      const saved = await apiJson('/api/me', {
        method: 'PUT',
        body: { display_name: displayName, avatar_url: avatarUrl, preferences: { email_notifications: emailNotifications, weekly_digest: weeklyDigest } },
      });
      setProfile(saved);
      setNotice('Profile saved.');
    } catch (err: any) { setError(err?.message || 'Could not save profile'); }
    finally { setBusy(''); }
  };
  const [password, setPassword] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const exportData = async () => {
    setBusy('export'); setError(''); setNotice('');
    try {
      const r = await apiFetch('/api/me', { method: 'POST', body: JSON.stringify({ action: 'export' }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error?.message || 'Export failed (owner/admin role required)');
      const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `resolveai-export-${d.workspace_id || 'workspace'}.json`;
      a.click();
      setNotice('Workspace export downloaded (JSON). It contains your workspace tables — store it securely.');
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };

  const changePassword = async (e: any) => {
    e.preventDefault(); setBusy('pw'); setError(''); setNotice('');
    try { await auth.updatePassword(password); setPassword(''); setNotice('Password updated. Other sessions remain valid until they expire — sign out everywhere from Supabase Auth settings if needed.'); }
    catch (err: any) { setError(err?.message || 'Could not update password'); }
    finally { setBusy(''); }
  };

  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteAccount = async () => {
    setConfirmDelete(false);
    setBusy('del'); setError(''); setNotice('');
    try {
      const r = await apiFetch('/api/me', { method: 'DELETE', body: JSON.stringify({ confirm_email: confirmEmail }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error?.message || 'Deletion failed');
      await auth.signOut();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(''); }
  };

  return (
    <div className='p-4 sm:p-6 lg:p-8 max-w-[900px] mx-auto space-y-6'>
      <div><h1 className='font-display text-3xl font-bold'>Profile &amp; security</h1><p className='text-slate-500 mt-1'>Signed in as <b>{auth.user?.email}</b></p></div>
      {notice && <div role='status' className='bg-emerald-50 ring-1 ring-emerald-200 text-emerald-800 rounded-2xl px-4 py-3 text-sm'>{notice}</div>}
      {loadError && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm'>Could not load your profile ({loadError}). Profile saving is disabled until it loads, so nothing can be overwritten accidentally.</div>}
      {error && <div role='alert' className='bg-rose-50 ring-1 ring-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm'>{error}</div>}

      <form onSubmit={saveProfile} className='bg-white rounded-3xl ring-1 ring-slate-100 p-6'>
        <h2 className='font-display font-bold flex gap-2 items-center'><span className='w-9 h-9 rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white grid place-items-center text-xs font-bold'>{initials}</span> Profile</h2>
        <div className='grid sm:grid-cols-2 gap-3 mt-4'>
          <label className='block'><span className='text-xs font-bold'>Display name</span><input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={120} className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' /></label>
          <label className='block'><span className='text-xs font-bold'>Avatar URL (https, optional)</span><input type='url' value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} placeholder='https://… (leave empty for initials)' className='w-full mt-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' /></label>
        </div>
        {avatarUrl.startsWith('https://') && <img src={avatarUrl} alt='' className='w-12 h-12 rounded-full object-cover mt-3 ring-1 ring-slate-200' onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
        <div className='space-y-3 mt-4'>
          <div className='flex items-center justify-between gap-3 max-w-sm'><span className='text-sm font-semibold'>Email notifications</span><Toggle checked={emailNotifications} onChange={setEmailNotifications} label='Email notifications' /></div>
          <div className='flex items-center justify-between gap-3 max-w-sm'><span className='text-sm font-semibold'>Weekly activity digest</span><Toggle checked={weeklyDigest} onChange={setWeeklyDigest} label='Weekly activity digest' /></div>
        </div>
        <p className='text-xs text-slate-400 mt-2'>Preferences are stored on your profile. Email delivery itself depends on server SMTP configuration.</p>
        <Button type='submit' variant='dark' loading={busy === 'profile'} disabled={!loaded} className='mt-4'>{loaded ? 'Save profile' : 'Loading profile…'}</Button>
      </form>

      <form onSubmit={changePassword} className='bg-white rounded-3xl ring-1 ring-slate-100 p-6'>
        <h2 className='font-display font-bold flex gap-2 items-center'><Lock size={18} /> Change password</h2>
        <div className='flex gap-2 mt-4'>
          <input type='password' required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder='New password (8+ characters)' className='flex-1 ring-1 ring-slate-200 rounded-xl px-3 py-2.5 text-sm' aria-label='New password' />
          <button disabled={!!busy} className='bg-slate-950 text-white px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50'>{busy === 'pw' ? 'Updating…' : 'Update password'}</button>
        </div>
        <button type='button' onClick={() => auth.signOut()} className='mt-4 text-sm font-bold text-slate-600 flex gap-2 items-center hover:text-slate-900'><LogOut size={15} /> Sign out</button>
      </form>

      <div className='bg-white rounded-3xl ring-1 ring-slate-100 p-6'>
        <h2 className='font-display font-bold flex gap-2 items-center'><Download size={18} /> Your data</h2>
        <p className='text-sm text-slate-500 mt-2'>Export the current workspace (conversations, messages, knowledge, tickets, billing, usage, audit logs) as JSON. Requires owner/admin role. Export is audit-logged.</p>
        <button disabled={!!busy} onClick={exportData} className='mt-4 bg-violet-600 text-white px-4 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50'>{busy === 'export' ? 'Preparing export…' : 'Export workspace data (JSON)'}</button>
      </div>

      <div className='bg-rose-50 rounded-3xl ring-1 ring-rose-200 p-6'>
        <h2 className='font-display font-bold text-rose-800 flex gap-2 items-center'><Trash2 size={18} /> Delete account</h2>
        <p className='text-sm text-rose-700/80 mt-2'>Removes your profile and memberships, then deletes your Supabase Auth user. Type your email to confirm. Workspace data owned solely by you should be exported/deleted first (Settings → Delete workspace).</p>
        <div className='flex gap-2 mt-4'>
          <input value={confirmEmail} onChange={(e) => setConfirmEmail(e.target.value)} placeholder='Confirm with your email' className='flex-1 ring-1 ring-rose-200 rounded-xl px-3 py-2.5 text-sm bg-white' aria-label='Confirm email for account deletion' />
          <button disabled={!!busy || confirmEmail.toLowerCase() !== (auth.user?.email || '').toLowerCase()} onClick={() => setConfirmDelete(true)} className='bg-rose-600 disabled:opacity-40 text-white px-4 py-2.5 rounded-xl text-sm font-bold'>{busy === 'del' ? 'Deleting…' : 'Delete my account'}</button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteAccount}
        title='Permanently delete your account?'
        body='Your profile and memberships are removed from every workspace, then your auth user is deleted. This cannot be undone. Workspaces you solely own should be deleted first from Settings → Delete workspace.'
        confirmLabel='Delete my account'
        danger
        busy={busy === 'del'}
      />
    </div>
  );
}
