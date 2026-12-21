# Deploy Krikbuzz Live

## Render

Use [`render.yaml`](../render.yaml) to create the two-replica API, core workers, AI worker, private PostgreSQL, and Key Value services in Singapore. The blueprint uses paid compute and a high-availability Postgres database. Confirm the workspace plan, compute budget, and available regions before provisioning. [Render Blueprint reference](https://render.com/docs/blueprint-spec)

Set `WEB_ORIGINS` on the API to the exact HTTPS web origins. Set `GEMINI_API_KEY` on the API for chat moderation and Ask and on the AI worker for commentary and innings summaries. For a quota-limited project, set `GEMINI_BALL_COMMENTARY=false` on the AI worker to use commentary built from match data and preserve quota for chat, Ask and summaries. Configure trusted proxy addresses for HTTP rate limiting using your ingress settings. Use system-issued `PORT` and `HOST=0.0.0.0` on the API. Run database migrations once through the API service's pre-deploy command before starting new worker versions. The migration credentials should be restricted to the deployment process in a hardened environment.

Set `GEMINI_MODEL` and `GEMINI_FALLBACK_MODELS` on the API and AI worker to override the default order. Use distinct structured-output models available to the project. Verify their quotas before deployment. Each process skips throttled models during cooldown, and the commentary job waits for model availability before retrying a provider. [Gemini rate limits](https://aistudio.google.com/docs/rate-limits)

Start the API with `pnpm --filter @krikbuzz/api start`. Run the simulator, outbox relay and settlement using `pnpm --filter @krikbuzz/worker start:core`. Run commentary, summaries and optional push notifications using `pnpm --filter @krikbuzz/worker start:ai`. Independent worker instances can attempt the same tick. The stored deadline and match row lock determine which one commits it.

For a deployment from local commits, [`Dockerfile`](../Dockerfile) builds a `linux/amd64` API and worker image from the local workspace. Build it with `docker build --platform linux/amd64 -t krikbuzz-backend .`. Render can pull it after it is published to an authorized private registry. Use the image's default API command and override the worker commands with `node apps/worker/dist/worker.js core` and `node apps/worker/dist/worker.js ai`. For an image-based service, the migration command is `node packages/db/dist/migrate.js`. [Render image deployments](https://render.com/docs/deploying-an-image)

## Vercel

Create a Next.js project rooted at `apps/web`. Keep shared workspace files available to the build. Set `API_ORIGIN` to the public HTTPS API origin and `WS_ORIGIN` to the corresponding WSS origin. The web app proxies HTTP requests under `/api` and the browser connects directly to the API for WebSockets. Keep preview environment values pointed at isolated staging services. [Vercel monorepos](https://vercel.com/docs/monorepos), [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Smoke check

1. Verify `/api/health` returns `{"status":"ok"}` and `/api/ready` returns `{"status":"ready"}` on the API origin.
2. Open `/matches/demo` and verify the head advances continually. Refresh, disconnect for several deliveries, and reconnect with your last seen sequence. Check the same deliveries through HTTP history.
3. Sign up through the web app. Sign out and sign back in. Test an early prediction and its standings after settlement. Check a benign chat message and moderation rejection in staging. Ask about the score and an unrelated statistic.
4. Run the local integration checks against a fresh staging fixture before launch. Monitor receive latency from the intended audience's region. Verify actual AI quotas, moderation deadlines, and webhook or notification credentials for enabled features.
5. Publish the Vercel site and API endpoint URLs. Evaluators can open `wss://<API_HOST>/ws?matchId=demo&since=<seq>` on the public API host.

## Recovery

- For Redis degradation, inspect the notification outbox and room reconciliation logs. Score and ball replay are available from PostgreSQL. Chat submissions may pause until Valkey and moderation recover.
- If the demo stops advancing, check the core worker, row locks, and the stored schedule. Restarting the worker resumes the saved fixture instead of resetting its cursor.
- Use the API readiness endpoint, Render metrics, and service logs to check database health. Exercise a point-in-time restore in staging before launch. Compare the recovered match head with the last published head before resuming writes. Reconcile published deliveries before reusing a cursor, or invalidate the affected timeline if reconstruction is impossible.
