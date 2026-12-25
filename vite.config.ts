import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
// @ts-ignore - plain JS dev adapter for the api/*.js serverless handlers
import resolveAiApiPlugin from './scripts/vite-api-plugin.js'

// Secrets are read explicitly in server code (api/_lib/env.js); nothing is
// blanket-copied into process.env defines here. Browser-exposed values must
// use the VITE_ prefix (only VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).
export default defineConfig({
  plugins: [react(), tailwindcss(), resolveAiApiPlugin()],
  server: { host: true, allowedHosts: true as const },
  preview: { host: true, allowedHosts: true as const },
  envPrefix: ['VITE_'],
})
