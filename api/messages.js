import supabase from './db-client.js';
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 try{
  if(req.method==='GET'){ const cid=req.query.conversation_id; let q=supabase.from('messages').select('*').order('created_at',{ascending:true}); if(cid) q=q.eq('conversation_id',Number(cid)); const {data,error}=await q; if(error) throw error; return res.status(200).json(data); }
  if(req.method==='POST'){ const b=req.body||{}; if(!b.conversation_id||!b.content) return res.status(400).json({error:'conversation_id and content required'}); const {data,error}=await supabase.from('messages').insert({conversation_id:b.conversation_id,sender:b.sender||'agent',content:b.content,confidence:b.confidence||null,source_title:b.source_title||''}).select().single(); if(error) throw error; await supabase.from('conversations').update({updated_at:new Date().toISOString(), ...(b.sender==='agent'?{status:'in_progress'}:{})}).eq('id',b.conversation_id); return res.status(201).json(data); }
  return res.status(405).json({error:'Method not allowed'});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
