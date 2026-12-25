import supabase from './db-client.js';
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 try{
  if(req.method==='GET'){ const {data,error}=await supabase.from('agents').select('*').order('id',{ascending:true}); if(error) throw error; return res.status(200).json(data); }
  if(req.method==='PUT'){ const b=req.body||{}; const payload={}; ['status','role','name'].forEach(k=>{if(b[k]!==undefined) payload[k]=b[k]}); const {data,error}=await supabase.from('agents').update(payload).eq('id',b.id).select().single(); if(error) throw error; return res.status(200).json(data); }
  return res.status(405).json({error:'Method not allowed'});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
