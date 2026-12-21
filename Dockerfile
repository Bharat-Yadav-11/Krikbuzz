FROM node:24.24.0-bookworm-slim

WORKDIR /app
RUN npm install --global pnpm@10.34.10
COPY . .
RUN pnpm install --frozen-lockfile --prod=false \
    && pnpm --filter @krikbuzz/api... --filter @krikbuzz/worker... build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
USER node

CMD ["node", "apps/api/dist/server.js"]
