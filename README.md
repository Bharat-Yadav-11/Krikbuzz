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

## Accounts

Open `/signup`, `/login`, or `/account` in the web app. The HTTP credential endpoints return a Bearer token. Direct API callers can send it as `Authorization: Bearer <token>` to `/api/auth/me`. Browser requests from an allowed web origin also get a refresh cookie. The API uses PostgreSQL for session revocation and Valkey for distributed login limits.

New accounts have the `fan` role. A database operator can change an existing account's role with `pnpm auth:role admin user@example.com` or `pnpm auth:role fan user@example.com`. The change revokes existing sessions, and the user signs in again to get a session for the new role.

On production API deployments, set `NODE_ENV=production`, `WEB_ORIGINS` to the comma-separated HTTPS web origins, and `REDIS_URL` to the private Valkey connection. Where a proxy terminates requests, configure `TRUSTED_PROXY_ADDRESSES` with the actual trusted ingress IP addresses or CIDRs so IP limits use the verified client address.

To run the authentication integration suite, set `AUTH_TEST_DATABASE_URL` to a migrated test database and `AUTH_TEST_REDIS_URL` to a test Valkey instance, then run `pnpm test`. The suite creates test accounts and verifies sessions against both services.

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` to verify changes.
