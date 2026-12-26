import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageSquare } from 'lucide-react';
import DemoWorkspace from '../src/components/DemoWorkspace';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <header className="bg-slate-950 text-white px-5 py-4">
      <div className="max-w-[1400px] mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 p-2.5"><MessageSquare aria-hidden="true" size={22} /></div>
          <div><div className="font-display font-bold text-lg">ResolveAI</div><div className="text-xs text-slate-300">AI customer support platform</div></div>
        </div>
        <span className="text-xs text-slate-300">Technical showcase</span>
      </div>
    </header>
    <main><DemoWorkspace standalone preview go={() => {}} /></main>
  </StrictMode>,
);
