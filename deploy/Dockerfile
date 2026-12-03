# SciAdv hospedado (backlog 128): uma imagem com a API, a interface e as migrações.
# Construir (na raiz do repositório): docker build -f deploy/Dockerfile -t sciadv .
# Rodar: veja deploy/docker-compose.yml e docs/HOSPEDAGEM.md.
FROM node:22-bookworm-slim AS montagem
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @sciadv/prazos build \
 && pnpm --filter @sciadv/api build \
 && pnpm --filter @sciadv/web build \
 && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static \
 && cp -r apps/web/public apps/web/.next/standalone/apps/web/public \
 && pnpm --filter @sciadv/api --config.node-linker=hoisted deploy --prod --legacy /saida/api \
 && rm -rf /saida/api/dist && cp -r apps/api/dist /saida/api/dist \
 && pnpm --filter @sciadv/db --config.node-linker=hoisted deploy --prod --legacy /saida/db \
 && cp -r apps/web/.next/standalone /saida/web

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 SCIADV_HOSPEDADO=sim SCIADV_ARQUIVOS_DIR=/dados/arquivos
RUN useradd --create-home --uid 10001 sciadv && mkdir -p /dados/arquivos && chown -R sciadv /dados
WORKDIR /app
COPY --from=montagem /saida/api /app/api
COPY --from=montagem /saida/db /app/db
COPY --from=montagem /saida/web /app/web
USER sciadv
VOLUME ["/dados"]
EXPOSE 3000 3001
# Comandos (o docker-compose escolhe um por serviço):
#   api:     node /app/api/dist/main.js
#   web:     node /app/web/apps/web/server.js
#   migrar:  node /app/db/scripts/migrar.mjs
CMD ["node", "/app/api/dist/main.js"]
