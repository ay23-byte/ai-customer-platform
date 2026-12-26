# ResolveAI application image (app + API). The database/Auth layer is
# Supabase (see docs/DEPLOYMENT_GUIDE.md) — configure via environment
# variables; never bake secrets into the image.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
# Vite embeds these browser-safe values at build time. Server-only secrets
# are deliberately not accepted as build arguments.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
COPY index.html vite.config.ts tsconfig*.json ./
COPY src ./src
COPY public ./public
COPY api ./api
COPY scripts/vite-api-plugin.js scripts/env-file.mjs ./scripts/
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY api ./api
# server.mjs imports ./env-file.mjs (loadDotEnv) — both must ship (07.22 fix).
COPY scripts/server.mjs scripts/env-file.mjs ./scripts/
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "scripts/server.mjs"]
