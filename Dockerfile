# Imagens de produção. Como usar: docs/DEPLOY.md.
#
#   app    o site e o worker, cada um com o seu comando
#   admin  migrations e comandos da plataforma. Só ela recebe a senha do dono do banco

FROM node:22-slim AS base
WORKDIR /app

FROM base AS source
# O Prisma aplica as migrations com a OpenSSL do sistema, que a imagem slim não traz.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma/schema.prisma prisma/
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .

FROM source AS admin
USER node
CMD ["npm", "run", "db:migrate"]

FROM source AS build
ENV NEXT_TELEMETRY_DISABLED=1
# Só para quem faz mais de um build da mesma versão: igual em todos. Sem isto, cada build tem o seu.
ARG APP_VERSION
RUN npm run build

# O último estágio é o que `docker build .` entrega.
FROM base AS app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
# Em milissegundos, e mais que os 90 s do proxy. Se o site fechasse antes uma conexão parada, um
# pedido que saísse no mesmo instante por ela viraria erro 502.
ENV KEEP_ALIVE_TIMEOUT=100000
COPY --from=build /app/.next/standalone ./
USER node
EXPOSE 3000
# A do site. O worker usa `node worker-health.mjs`.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
