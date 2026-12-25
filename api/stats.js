import supabase from './db-client.js';
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 try{
  const [conv,kb,msgs,agents,sub]=await Promise.all([supabase.from('conversations').select('*').order('updated_at',{ascending:false}),supabase.from('knowledge_sources').select('*'),supabase.from('messages').select('*'),supabase.from('agents').select('*'),supabase.from('subscriptions').select('*').limit(1)]);
  const conversations=conv.data||[]; const aiMsgs=(msgs.data||[]).filter(m=>m.sender==='ai'); const avgConf=aiMsgs.length? aiMsgs.reduce((s,m)=>s+Number(m.confidence||0),0)/aiMsgs.length:0;
  const resolved=conversations.filter(c=>['ai_resolved','resolved'].includes(c.status)).length;
  const sats=conversations.filter(c=>c.satisfaction).map(c=>Number(c.satisfaction));
  const channels={}; conversations.forEach(c=>channels[c.channel]=(channels[c.channel]||0)+1);
  const days=[]; for(let i=13;i>=0;i--){ const d=new Date(); d.setDate(d.getDate()-i); const key=d.toISOString().slice(0,10); const count=conversations.filter(c=>String(c.created_at).slice(0,10)===key).length; days.push({date:key,label:d.toLocaleDateString('en-GB',{day:'numeric',month:'short'}),count, escalated:conversations.filter(c=>String(c.created_at).slice(0,10)===key && c.status==='escalated').length}); }
  // If seed dates sparse, ensure chart has shape by counting all by weekday fallback is kept honest: days as computed
  return res.status(200).json({total_conversations:conversations.length, ai_resolved:conversations.filter(c=>c.status==='ai_resolved').length, escalated:conversations.filter(c=>c.status==='escalated').length, in_progress:conversations.filter(c=>c.status==='in_progress').length, resolved, resolution_rate:conversations.length?Math.round(resolved/conversations.length*100):0, avg_confidence:Math.round(avgConf*10)/10, csat:sats.length?Math.round(sats.reduce((a,b)=>a+b,0)/sats.length*10)/10:0, knowledge_count:(kb.data||[]).length, active_knowledge:(kb.data||[]).filter(k=>k.is_active).length, total_chunks:(kb.data||[]).reduce((s,k)=>s+Number(k.chunks||0),0), ai_messages:aiMsgs.length, channels, days, recent:conversations.slice(0,6), escalations:conversations.filter(c=>c.status==='escalated').slice(0,5), subscription:(sub.data||[])[0]||null, agents:agents.data||[]});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
