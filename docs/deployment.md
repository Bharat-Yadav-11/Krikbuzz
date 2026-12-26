# Deploy Krikbuzz Live

The public site uses Vercel for the Next.js app and Render for the API, WebSocket hubs, background workers, PostgreSQL, and Valkey. The deployment seeds the `demo` match through migrations. It uses its own database. Copy local data into it only as part of an explicit migration.

## Before provisioning

- Choose the repository and revision to release, and confirm the Render workspace and Vercel project that will own it. The [Blueprint](../render.yaml) uses paid services in Singapore.
- Run the checks listed in [README.md](../README.md#tests-and-verification). The local 50-client test verifies the replay and latency baseline. Measure the hosted delivery times from the audience’s region during the smoke check.
- Keep production database credentials, Gemini and VAPID keys in the hosting dashboards. Use isolated settings for staging and preview. Keep staging test accounts separate from production accounts.

## Render

Use [`render.yaml`](../render.yaml) to create the two-replica API, core workers, AI worker, private PostgreSQL, and Key Value services in Singapore. The blueprint uses paid compute and a high-availability Postgres database. Confirm the workspace plan, compute budget, and available regions before provisioning. [Render Blueprint reference](https://render.com/docs/blueprint-spec)

Deploy the API and wait for `/api/ready` to pass before validating the workers against that schema. The Blueprint runs migrations through the API pre-deploy command, and sets automatic deployments to off for the services. Run migrations once per schema release. For a hardened deployment, give the migration process its own identity with the required schema permissions.

Start the API with `pnpm --filter @krikbuzz/api start`. Run the simulator, outbox relay and settlement using `pnpm --filter @krikbuzz/worker start:core`. Run commentary, summaries and optional push notifications using `pnpm --filter @krikbuzz/worker start:ai`. Independent worker instances can attempt the same tick. The stored deadline and match row lock determine which one commits it.

For a deployment from local commits, [`Dockerfile`](../Dockerfile) builds a `linux/amd64` API and worker image from the local workspace. Build it with `docker build --platform linux/amd64 -t krikbuzz-backend .`. Render can pull it after it is published to an authorized private registry. Use the image's default API command and override the worker commands with `node apps/worker/dist/worker.js core` and `node apps/worker/dist/worker.js ai`. For an image-based service, the migration command is `node packages/db/dist/migrate.js`. [Render image deployments](https://render.com/docs/deploying-an-image)

## Vercel

Create a Next.js project rooted at `apps/web` and allow source files outside that directory so the shared workspace packages are included. [`apps/web/vercel.json`](../apps/web/vercel.json) configures the web build and Singapore region. The web app proxies HTTP requests under `/api`. The browser opens WebSockets directly against the API. [Vercel monorepos](https://vercel.com/docs/monorepos), [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

Once you know the public Vercel origin, add it to the Render API’s `WEB_ORIGINS` and deploy the API configuration. Set the HTTP and WebSocket origins on the Vercel project and deploy the frontend. Keep Preview values pointed at staging services.

## Service configuration

| Service | Set or verify |
| --- | --- |
| Render API and workers | The Blueprint injects private `DATABASE_URL` and `REDIS_URL`, and shares `NODE_ENV=production` and `REALTIME_NAMESPACE`. All replicas and workers in one environment need the same namespace. |
| Render API | Use `HOST=0.0.0.0` and Render’s `PORT`. Set `WEB_ORIGINS` to the exact HTTPS frontend origins separated by commas. Set `GEMINI_API_KEY` for chat moderation and model-assisted Ask. Where an ingress proxies requests, set `TRUSTED_PROXY_ADDRESSES` to the verified proxy IP addresses or CIDRs. |
| Render core workers | Run `start:core` for scheduled deliveries, Pub/Sub relay, and prediction settlement. |
| Render AI worker | Run `start:ai`. `GEMINI_API_KEY` is required at startup. Set `GEMINI_BALL_COMMENTARY=false` on a quota-limited project to leave more Gemini quota for chat, Ask, and summaries. |
| Vercel web app | Set `API_ORIGIN=https://<render-api-host>` and `WS_ORIGIN=wss://<render-api-host>`. The Gemini key, database credentials, and VAPID private key belong on Render. |

Set `GEMINI_MODEL` and `GEMINI_FALLBACK_MODELS` on the API and AI worker to override the order documented in the [README](../README.md#ai-usage-log). Verify that all configured models are available to your Gemini project. Each process skips throttled models while they cool down. The worker stores match-data commentary during outages and defers AI retries until a model is eligible. [Gemini rate limits](https://aistudio.google.com/docs/rate-limits)

### Cloudflare ball commentary

In Render, open **Environment** on the service that runs the AI worker. For a combined API and worker deployment, use that single web service. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` from [Workers AI REST setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/). Set `CLOUDFLARE_AI_MODEL=@cf/ibm-granite/granite-4.0-h-micro` or leave the model unset for that default. Store these in the backend environment only. Keep `GEMINI_API_KEY` for moderation, Ask and highlights.

Deploy the API and worker on Render and the web app on Vercel together. Use the same REDIS_URL and REALTIME_NAMESPACE for both backend processes. Remove obsolete COMMENTARY_VIEWERS_ONLY overrides. In Render logs, check “Commentary audience changed” for active true after opening one match or admin page and false after hiding all tabs for ten seconds plus one delivery interval. Calls already in flight can finish. Check Workers AI request counts separately because a response can fail validation even when inference succeeds.

Open the demo in a visible tab, then check `/api/matches/demo/commentary?since=<head>` using the sequence from the snapshot before the new ball. Look for a new line with `generated: true`. Repeat with a second tab to check both receive the same line. Hide or close all live score tabs. New balls should get factual lines and commentary inference usage should stop after any in-flight request finishes. A lost connection stops renewing its ten-second lease, even if the hub has not detected the disconnect.

### Wicket push notifications

Generate a VAPID key pair as described in the [README](../README.md#feature-status). Set the same `VAPID_PUBLIC_KEY` on the Render API and AI worker. Set `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` on the AI worker. Use a monitored contact address in `mailto:you@example.com` form for the subject. Verify delivery on the HTTPS site with a signed-in account, a supported browser, and notification permission. Keep the key pair stable for existing subscriptions.

Confirm **Turned on** survives a refresh in a signed-in match tab. Switch to **Turned off**, refresh and verify the next wicket stays silent. Keep the same API and worker database. Redeploy the API, worker and web app together and reload open tabs to pick up the new service worker.

### Evaluator accounts

Create separate accounts for a fan and an evaluator admin on the target environment. To promote the admin, run `node apps/api/dist/set-role.js admin evaluator-admin@example.test` from the repository root in a trusted API environment with its `DATABASE_URL` configured. Substitute the actual test account’s email and sign in again after promotion. Share privileged login details privately with the evaluator.

## Smoke check

1.  Verify `/api/health` returns `{"status":"ok"}` and `/api/ready` returns `{"status":"ready"}` on the API origin.
2.  Open `/matches/demo` and verify the head advances continually. Refresh, disconnect for several deliveries, and reconnect with your last seen sequence. Check the same deliveries through HTTP history.
3.  Sign up through the web app. Sign out and sign back in. Test an early prediction and its standings after settlement. Check a benign chat message and moderation rejection in staging. Ask about the score and an unrelated statistic.
4.  Run the local integration checks against a fresh staging fixture before launch. Monitor receive latency from the intended audience's region. Verify actual AI quotas, moderation deadlines, and webhook or notification credentials for enabled features.
5.  Publish the Vercel site and API endpoint URLs. Evaluators can open `wss://<API_HOST>/ws?matchId=demo&since=<seq>` on the public API host.

### Simulator and bonus walkthrough

- Watch the live page through the end of a game. Confirm the result appears briefly, followed by **Innings 1** of the next game. Check that the score resets and settled leaderboard points persist and the delivery sequence continues.
- With the evaluator admin account, open the profile menu and select **Simulate the demo match**. Click **Add delivery** while another browser watches the match page. Confirm the extra ball appears in the live feed and that a fan account receives `403` from the admin endpoint.
- Visit **Scorecard** after an innings ends and verify three highlights. Open it while online, then disconnect and reopen the saved scorecard. Check that the live view resumes after reconnect.
- In a supported browser, try **Use voice** in Ask and confirm the input fills before submission. Enable **Wicket alerts** with production VAPID configured, then wait for a wicket and verify that the browser shows a notification.

## Recovery

- For Redis degradation, inspect the notification outbox and room reconciliation logs. Score and ball replay are available from PostgreSQL. Chat submissions may pause until Valkey and moderation recover.
- If the demo stops advancing, check the core worker, row locks, and the stored schedule. Restarting the worker resumes the saved fixture instead of resetting its cursor.
- If a result disappears quickly, check the next innings and delivery sequence. The first ball after a result starts a fresh game at the same `/matches/demo` URL. The sequence continues across games. The Predictions tab and leaderboard include earlier games. [Simulator lifecycle](architecture.md#always-live-simulator)
- If Gemini returns `429`, check available per-model quota. Core scoring and replay continue. When every model is unavailable, existing chat stays readable and new messages can be retried after moderation recovers. Use the configured match-data commentary mode to preserve quota during extended demo runs.
- Use the API readiness endpoint, Render metrics, and service logs to check database health. Exercise a point-in-time restore in staging before launch. Compare the recovered match head with the last published head before resuming writes. Reconcile published deliveries before reusing a cursor, or invalidate the affected timeline if reconstruction is impossible.
