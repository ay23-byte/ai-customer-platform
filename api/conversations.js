import supabase from './db-client.js';
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 try{
  if(req.method==='GET'){ let q=supabase.from('conversations').select('*, agents(name)').order('updated_at',{ascending:false}); if(req.query.status) q=q.eq('status',req.query.status); const {data,error}=await q; if(error) throw error; return res.status(200).json(data); }
  if(req.method==='POST'){ const b=req.body||{}; const {data,error}=await supabase.from('conversations').insert({customer_name:b.customer_name||'Website Visitor',customer_email:b.customer_email||'',channel:b.channel||'Chat widget',subject:b.subject||'New enquiry',status:b.status||'ai_resolved',priority:b.priority||'normal',assigned_to:b.assigned_to||null}).select().single(); if(error) throw error; return res.status(201).json(data); }
  if(req.method==='PUT'){ const b=req.body||{}; if(!b.id) return res.status(400).json({error:'id required'}); const payload={updated_at:new Date().toISOString()}; ['status','priority','assigned_to','satisfaction','subject'].forEach(k=>{if(b[k]!==undefined) payload[k]=b[k]}); const {data,error}=await supabase.from('conversations').update(payload).eq('id',b.id).select().single(); if(error) throw error; return res.status(200).json(data); }
  if(req.method==='DELETE'){ const {id}=req.body||{}; await supabase.from('messages').delete().eq('conversation_id',id); const {error}=await supabase.from('conversations').delete().eq('id',id); if(error) throw error; return res.status(200).json({ok:true}); }
  return res.status(405).json({error:'Method not allowed'});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
