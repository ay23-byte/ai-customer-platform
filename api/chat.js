import supabase from './db-client.js';
function tokens(s){ return String(s||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(w=>w.length>2 && !['what','how','can','the','and','for','your','you','does','with','this','that','when','where','will'].includes(w)); }
function sentences(content){ return String(content||'').split(/(?<=[.!?])\s+/).filter(Boolean); }
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
 try{
  const {question,customer_name}=req.body||{}; if(!question) return res.status(400).json({error:'question required'});
  const [{data:kb},{data:settingsRows},{data:subs},{data:agents}]=await Promise.all([supabase.from('knowledge_sources').select('*').eq('is_active',true),supabase.from('bot_settings').select('*').limit(1),supabase.from('subscriptions').select('*').limit(1),supabase.from('agents').select('*').eq('status','online')]);
  const settings=(settingsRows||[])[0]||{bot_name:'Resolve AI',fallback_message:"I want to make sure you get the right answer, so I'm connecting you with a specialist.",escalation_threshold:62,tone:'Friendly'};
  const qTokens=tokens(question);
  const scored=(kb||[]).map(src=>{ const hay=(src.title+' '+src.category+' '+src.content).toLowerCase(); let score=0; qTokens.forEach(t=>{ if(hay.includes(t)) score+= src.title.toLowerCase().includes(t)?3:1; }); return {src,score}; }).sort((a,b)=>b.score-a.score);
  const best=scored[0]; const threshold=Number(settings.escalation_threshold||62);
  let confidence= best? Math.min(97, Math.round(42 + best.score*9 + (best.score>=4?12:0))) : 28;
  if(!best || best.score===0) confidence=24;
  const escalated = confidence < threshold;
  let answer=''; let sourceTitle='';
  if(!escalated && best){
    sourceTitle=best.src.title; const sents=sentences(best.src.content); const relevant=sents.filter(s=>qTokens.some(t=>s.toLowerCase().includes(t))); const picked=(relevant.length?relevant:sents).slice(0,3).join(' ');
    answer=`${picked} \n\nIf you'd like, I can also walk you through the next step — just tell me a bit more about your situation.`;
    // increment views
    await supabase.from('knowledge_sources').update({views:Number(best.src.views||0)+1}).eq('id',best.src.id);
  } else {
    answer=`${settings.fallback_message} I've created a priority ticket and shared our conversation so you won't need to repeat yourself. A specialist${(agents&&agents[0])?` (${agents[0].name.split(' ')[0]}'s team)`:''} will reply by email shortly.`;
  }
  const assigned = escalated && agents && agents.length ? agents[Math.floor(Math.random()*agents.length)].id : null;
  const {data:conv,error:cErr}=await supabase.from('conversations').insert({customer_name:customer_name||'Website Visitor',customer_email:'visitor@website.chat',channel:'Chat widget',subject:String(question).slice(0,90),status:escalated?'escalated':'ai_resolved',priority:escalated?'high':'normal',assigned_to:assigned}).select().single(); if(cErr) throw cErr;
  await supabase.from('messages').insert([{conversation_id:conv.id,sender:'customer',content:question},{conversation_id:conv.id,sender:'ai',content:answer,confidence,source_title:sourceTitle}]);
  const sub=(subs||[])[0]; if(sub) await supabase.from('subscriptions').update({ai_messages_used:Number(sub.ai_messages_used||0)+1, human_handoffs:Number(sub.human_handoffs||0)+(escalated?1:0)}).eq('id',sub.id);
  return res.status(200).json({answer,confidence,escalated,conversation_id:conv.id,source:sourceTitle,bot_name:settings.bot_name,threshold, matched:scored.filter(s=>s.score>0).slice(0,3).map(s=>({title:s.src.title,type:s.src.type,score:s.score}))});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
