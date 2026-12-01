# VGS FLOW API server. Build context = the REPOSITORY ROOT (fly.toml points here), because the server runs the
# business rules from ../backend and applies the migrations from ../supabase/migrations.
FROM node:22-slim

ENV NODE_ENV=production PORT=8080
WORKDIR /app

# Dependencies first (cached unless package files change). Production only: no test database is installed.
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev && npm cache clean --force

# The rules (unchanged), the schema, and the server. NOTHING secret is copied: no .env, no tests.
COPY backend backend
COPY supabase/migrations supabase/migrations
COPY server/src server/src
COPY server/tools server/tools

USER node
WORKDIR /app/server
EXPOSE 8080
# Keep the JavaScript heap inside a 256 MB machine (rules thread + database thread + table cache).
CMD ["node", "--max-old-space-size=170", "src/index.js"]
