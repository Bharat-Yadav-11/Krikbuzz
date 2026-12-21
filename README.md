# Krikbuzz Live

A live cricket match centre built with Next.js, Fastify and PostgreSQL. See the [project brief](goal.md) and [architecture](docs/architecture.md).

## Local development

Use Node.js 24.24.0, pnpm 10.34.10 and Docker Compose. Copy the root `.env.example` to `.env`, then run:

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

The match directory is at `http://localhost:3000`. The API is at `http://127.0.0.1:4000`. The liveness probe is `/api/health` and the database readiness probe is `/api/ready`. The web app defaults to the local API. Set `API_ORIGIN` in `apps/web/.env.local` to use a different backend.

The initial migration seeds the simulator's public match as scheduled. The live match lifecycle begins when the simulator is implemented.

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` to verify changes.
