import supabase from './db-client.js';
export default async function handler(req,res){
 res.setHeader('Access-Control-Allow-Origin','*'); res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS'); res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization'); if(req.method==='OPTIONS') return res.status(204).end();
 try{
  if(req.method==='GET'){ const [s,i]=await Promise.all([supabase.from('subscriptions').select('*').limit(1),supabase.from('invoices').select('*').order('created_at',{ascending:false})]); return res.status(200).json({subscription:(s.data||[])[0]||null,invoices:i.data||[]}); }
  if(req.method==='PUT'){ const b=req.body||{}; if(b.invoice_id){ const {data,error}=await supabase.from('invoices').update({status:'paid'}).eq('id',b.invoice_id).select().single(); if(error) throw error; return res.status(200).json(data); } if(b.plan_name){ const {data,error}=await supabase.from('subscriptions').update({plan_name:b.plan_name,monthly_fee:b.monthly_fee,included_messages:b.included_messages,overage_rate:b.overage_rate}).eq('id',b.id).select().single(); if(error) throw error; return res.status(200).json(data); } return res.status(400).json({error:'Nothing to update'}); }
  return res.status(405).json({error:'Method not allowed'});
 }catch(err){ console.error(err); return res.status(500).json({error:err.message}); }
}
