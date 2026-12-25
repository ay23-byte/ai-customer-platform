import supabase from './db-client.js';
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 try{
  if(req.method==='GET'){ const {data,error}=await supabase.from('knowledge_sources').select('*').order('created_at',{ascending:false}); if(error) throw error; return res.status(200).json(data); }
  if(req.method==='POST'){ const b=req.body||{}; if(!b.title||!b.content) return res.status(400).json({error:'Title and content are required'}); const chunks=Math.max(1,Math.ceil(String(b.content).length/420)); const {data,error}=await supabase.from('knowledge_sources').insert({title:b.title,type:b.type||'document',category:b.category||'General',content:b.content,source_url:b.source_url||'',status:'ready',is_active:true,chunks,views:0}).select().single(); if(error) throw error; return res.status(201).json(data); }
  if(req.method==='PUT'){ const b=req.body||{}; if(!b.id) return res.status(400).json({error:'id required'}); const payload={}; ['title','type','category','content','source_url','status','is_active'].forEach(k=>{if(b[k]!==undefined) payload[k]=b[k]}); if(payload.content) payload.chunks=Math.max(1,Math.ceil(String(payload.content).length/420)); const {data,error}=await supabase.from('knowledge_sources').update(payload).eq('id',b.id).select().single(); if(error) throw error; return res.status(200).json(data); }
  if(req.method==='DELETE'){ const {id}=req.body||{}; const {error}=await supabase.from('knowledge_sources').delete().eq('id',id); if(error) throw error; return res.status(200).json({ok:true}); }
  return res.status(405).json({error:'Method not allowed'});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
