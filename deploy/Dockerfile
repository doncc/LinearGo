FROM node:24.24.0-slim AS builder

WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/domain/package.json packages/domain/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN npm install --no-audit --no-fund

COPY packages ./packages
COPY apps ./apps
COPY doc ./doc

RUN npm run build

FROM node:24.24.0-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3840
ENV UPLOAD_DIR=/data/uploads

COPY --chown=node:node --from=builder /app/package.json ./
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/packages ./packages
COPY --chown=node:node --from=builder /app/apps/server ./apps/server
COPY --chown=node:node --from=builder /app/apps/web/dist ./apps/web/dist
COPY --chown=node:node --from=builder /app/doc ./doc

RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node

EXPOSE 3840

HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3840/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["sh", "-c", "node apps/server/dist/db/migrate.js && node apps/server/dist/index.js"]
