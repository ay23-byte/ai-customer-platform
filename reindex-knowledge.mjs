import { createClient } from '@supabase/supabase-js';
import { tryEmbed } from './api/_lib/ai/rag.js';

const url =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL;

const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  throw new Error('Missing Supabase server configuration');
}

const db = createClient(url, key, {
  auth: {
    persistSession: false,
    autoRefreshToken: false
  }
});

const workspaceId =
  '57c69ce9-cf8f-4bce-a30b-600cf41ab026';

const { data: chunks, error } = await db
  .from('knowledge_chunks')
  .select('id, content')
  .eq('workspace_id', workspaceId)
  .is('embedding', null);

if (error) throw error;

console.log('Missing embeddings:', chunks.length);

let success = 0;
let failed = 0;

for (const chunk of chunks) {
  try {
    const result = await tryEmbed([chunk.content]);

    const vector = result.vectors?.[0];

    if (!vector || vector.length !== 1536) {
      throw new Error(
        result.error || 'Invalid embedding dimensions'
      );
    }

    const { data, error: updateError } = await db
      .from('knowledge_chunks')
      .update({
        embedding: `[${vector.join(',')}]`
      })
      .eq('id', chunk.id)
      .eq('workspace_id', workspaceId)
      .is('embedding', null)
      .select('id')
      .single();

    if (updateError) throw updateError;

    success++;
    console.log('Indexed:', data.id);
  } catch (e) {
    failed++;
    console.error('Failed:', chunk.id, e.message);
  }
}

console.log({
  total: chunks.length,
  success,
  failed
});

if (failed) process.exitCode = 1;
