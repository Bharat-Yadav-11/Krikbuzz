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

`pnpm dev` starts the web app, Fastify API, and worker. The first run starts the `demo` simulator. It records a delivery about every 2.5 seconds and starts another T20 fixture after the result. Docker runs PostgreSQL and Valkey. `docker compose stop` pauses both without removing their volumes.

Open `/matches/demo` for the live view, scorecard, predictions, leaderboard, fan chat and Ask. Connect WebSockets directly to `ws://127.0.0.1:4000/ws?matchId=demo&since=0`. The historical REST endpoint is `/api/matches/demo/balls?since=0`. Use the snapshot for normal page entry so loading the page does not replay the entire demo history.

### Providers and optional features

- Set `GEMINI_API_KEY` in the root `.env` to enable chat moderation, generated commentary, innings summaries and model-assisted Ask. Gemini 3.5 Flash-Lite is the default. When a model returns a rate limit or temporary provider error, the app cools it down and tries Gemini 3.6 Flash, then Gemini 3.1 Flash-Lite. Override the primary with `GEMINI_MODEL` and the comma-separated fallback list with `GEMINI_FALLBACK_MODELS`, or set the list to an empty string to use only the primary. Check the available quotas for your project in [Google AI Studio](https://aistudio.google.com/rate-limit).
- If every model is unavailable, scores, ball commentary, innings summaries and common Ask questions still use match data. The API publishes chat only after approval, so chat reads still work and posting returns a retryable error.
- On the free tier, set `GEMINI_BALL_COMMENTARY=false` in the root `.env` to use commentary built from match data and leave Gemini quota for chat, innings summaries and Ask. Restart `pnpm dev` after changing local settings.
- The scoreboard can open a saved scorecard when offline. View the Scorecard tab online to save it in a browser with service worker support. Voice Ask uses browser speech recognition when available.
- Web Push is opt-in. Generate VAPID keys using `pnpm --filter @krikbuzz/worker exec web-push generate-vapid-keys`. Set `VAPID_PUBLIC_KEY` on the API and `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, and `VAPID_PRIVATE_KEY` on the AI worker. Use HTTPS on the deployed site. Keep the private key out of Git and browser environment variables.

## Accounts

Select **Login** to sign in, or follow the link from `/login` to `/signup` to create an account. Once signed in, open your profile menu in the header to sign out. The HTTP credential endpoints return a Bearer token. Direct API callers can send it as `Authorization: Bearer <token>` to `/api/auth/me`. Browser requests from an allowed web origin also get a refresh cookie. The API uses PostgreSQL for session revocation and Valkey for distributed login limits.

New signup passwords need at least 10 characters, including an uppercase letter, a lowercase letter, a number, and a special character. Focus the signup password field to see the checklist update as you type. The API checks all five rules before storing the Argon2id password hash. Existing accounts keep their passwords.

New accounts have the `fan` role. A database operator can change an existing account's role with `pnpm auth:role admin user@example.com` or `pnpm auth:role fan user@example.com`. The change revokes existing sessions, and the user signs in again to get a session for the new role.

On production API deployments, set `NODE_ENV=production`, `WEB_ORIGINS` to the comma-separated HTTPS web origins, and `REDIS_URL` to the private Valkey connection. Where a proxy terminates requests, configure `TRUSTED_PROXY_ADDRESSES` with the actual trusted ingress IP addresses or CIDRs so IP limits use the verified client address.

To run the authentication integration suite, set `AUTH_TEST_DATABASE_URL` to a migrated test database and `AUTH_TEST_REDIS_URL` to a test Valkey instance, then run `pnpm test`. The suite creates test accounts and verifies sessions against both services.

For the full suite, also create a fresh, dedicated database for `MATCH_TEST_DATABASE_URL`. Apply `pnpm db:migrate` with `DATABASE_URL` set to each test database before running the tests. The live suite drives 50 WebSocket connections across two API instances, tests ordered replay and database recovery without Pub/Sub, and runs predictions, moderation, and grounded answers using local provider stubs.

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` to verify changes.

## Deployment

The [deployment runbook](docs/deployment.md) describes Render and Vercel setup, first-run smoke checks, and recovery procedures.
