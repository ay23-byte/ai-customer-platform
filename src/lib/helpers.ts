export const fmtDate=(d?:string)=> d? new Date(d).toLocaleDateString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) : '—';
export const money=(n:any)=> '$'+Number(n||0).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
export const statusStyle=(s:string)=>({ai_resolved:'bg-emerald-50 text-emerald-700 ring-emerald-200',resolved:'bg-emerald-50 text-emerald-700 ring-emerald-200',escalated:'bg-rose-50 text-rose-700 ring-rose-200',in_progress:'bg-amber-50 text-amber-700 ring-amber-200',open:'bg-sky-50 text-sky-700 ring-sky-200'} as any)[s]||'bg-slate-100 text-slate-600 ring-slate-200';
export const initials=(n:string)=> n.split(' ').map(x=>x[0]).slice(0,2).join('').toUpperCase();
