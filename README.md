# Krikbuzz Live

Krikbuzz Live is a real-time match centre for a continuous simulated T20 game between **Coastal Kings** and **Deccan Strikers**. Follow every ball, check the scorecard, predict the next over, and talk to other fans while the match is in progress.

## Interview demo

**[Sign in to the live site](https://krikbuzz-snowy.vercel.app/login)** · [Watch the match](https://krikbuzz-snowy.vercel.app/matches/demo) · [Open the admin simulator](https://krikbuzz-snowy.vercel.app/admin/matches/demo)

Both accounts are already registered on the live site. **Use the Admin login to test the simulator.** Anyone can sign up as a fan. Only a database operator can grant the admin role.

| Account | Email | Password | What to try |
| --- | --- | --- | --- |
| **Admin** | `admin@example.test` | `LocalAdmin!2026` | Open the simulator and select **Add delivery** once. |
| **Fan** | `fan@example.test` | `LocalFan!2026` | Watch the score update, predict the next over, post in Chat, or ask a match question. |

For a two-minute walkthrough, open the fan account in a regular window and the admin account in a private window. Keep **Live** visible beside the simulator. Adding a delivery advances the shared match immediately. The automatic simulation keeps running.

> **Shared demo accounts** are available to everyone who can read this page. Use them only for the demo and rotate their passwords after the interview.

The app uses Next.js and React for the match centre, Fastify for HTTP and WebSockets, PostgreSQL for durable data, Valkey for live notifications and rate limits, Cloudflare Workers AI (IBM Granite) for ball reactions, and Gemini for chat moderation, Ask, and innings highlights. See the [project brief](goal.md), [architecture](docs/architecture.md), and [deployment runbook](docs/deployment.md).

[Local setup](#run-locally) · [Demo walkthrough](#how-the-simulated-match-works) · [Feature status](#feature-status) · [AI usage](#ai-usage-log) · [API contract](#api-contract) · [Tests](#tests-and-verification)

## Run locally

Use **Node.js 24.24.0**, **pnpm 10.34.10**, and Docker with Compose. Start Docker Desktop on Windows. Run the following from the repository root in PowerShell.

```powershell
if (-not (Test-Path -LiteralPath '.env')) {
  Copy-Item -LiteralPath '.env.example' -Destination '.env'
}

pnpm.cmd install --frozen-lockfile
docker compose up -d --wait
pnpm.cmd db:migrate
pnpm.cmd dev
```

Use `pnpm` in Bash or another shell. `pnpm dev` runs the web app, API, and worker. Docker runs PostgreSQL and Valkey. The default configuration is enough for local accounts, the simulator, scoring, predictions, and reading chat.

| Entry point | Local address |
| --- | --- |
| Match directory | [http://localhost:3000](http://localhost:3000) |
| Live demo | [http://localhost:3000/matches/demo](http://localhost:3000/matches/demo) |
| API liveness | [http://127.0.0.1:4000/api/health](http://127.0.0.1:4000/api/health) |
| API database readiness | [http://127.0.0.1:4000/api/ready](http://127.0.0.1:4000/api/ready) |
| Direct WebSocket | `ws://127.0.0.1:4000/ws?matchId=demo&since=0` |
| PostgreSQL and Valkey | `127.0.0.1:55432` and `127.0.0.1:56379` |

Keep Docker running during development. To stop, press `Ctrl+C` in the dev terminal, then run `docker compose stop` from the root. PostgreSQL saves its files in the `krikbuzz_postgres` Docker volume. Starting Compose again brings back the same accounts and match history.

### Environment files

[Root `.env.example`](.env.example) is the template for the real root `.env`. Docker Compose, the API, the worker, and the migration script use it. [`apps/web/.env.example`](apps/web/.env.example) shows optional Next.js connection overrides. Create `apps/web/.env.local` only if the local frontend should use a different backend. The default API and WebSocket addresses already point to port 4000. These real environment files are ignored by Git.

| Setting | Where it goes | What it controls |
| --- | --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Root `.env` | Docker’s local PostgreSQL setup. |
| `DATABASE_URL`, `REDIS_URL` | Root `.env` | PostgreSQL and Valkey connections. Keep the local database URL aligned with the Docker settings. |
| `HOST`, `PORT`, `WEB_ORIGINS`, `REALTIME_NAMESPACE` | Root `.env` | API bind address, allowed browser origins, and Pub/Sub namespace. The template works for the default local ports. |
| `GEMINI_API_KEY` | Root `.env` | Enables moderation, innings summaries, model-assisted Ask, and Gemini commentary when Cloudflare is unconfigured. |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS` | Root `.env`, optional | Override the primary and ordered fallback models. Use a comma-separated list. An empty fallback list uses only the primary. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Root `.env` for the worker | Set both to use Workers AI for ball reactions. Keep the Gemini key for moderation, Ask and summaries. |
| `CLOUDFLARE_AI_MODEL` | Root `.env`, optional | Defaults to `@cf/ibm-granite/granite-4.0-h-micro`. The short name `granite-4.0-h-micro` also works. |
| `GEMINI_BALL_COMMENTARY=false` | Root `.env`, optional | Disables Gemini ball calls. The worker uses Granite if configured, otherwise the delivery description. |
| `COMMENTARY_EVERY_BALL` | AI worker, optional | Set `true` to request AI commentary on every fresh ball during a full evaluation. It spends quota even while idle. The default waits for viewers. |
| `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Root `.env`, optional | Enable wicket push notifications. The subject is a contact address in `mailto:you@example.com` form. |
| `API_ORIGIN`, `WS_ORIGIN` | `apps/web/.env.local`, optional | HTTP backend and direct WebSocket addresses for Next.js. |

Restart `pnpm dev` after changing local environment values. Set production values in the Render and Vercel dashboards using the [deployment guide](docs/deployment.md#service-configuration).

### Local test logins

A fresh local database contains the demo match and starts with no users. Create both [interview accounts](#interview-demo) through [local sign-up](http://localhost:3000/signup). Both start as fans. From the repository root, run the following command against your local database to promote the admin. Sign in again because changing a role revokes existing sessions.

```powershell
pnpm.cmd auth:role admin admin@example.test
```

New signups require at least ten characters, including an uppercase letter, a lowercase letter, a number, and a special character. The browser checklist appears when the password field gains focus. The API applies the same rules and saves an Argon2id password hash in PostgreSQL. Existing accounts keep their passwords. For new signups, use a compliant password in place of `password123` from the original [signup example](goal.md#42-authentication).

### Cloudflare ball commentary

**Match commentary** uses the recorded outcome and cricket phrases chosen by the app. It can include a joke or a second sentence. **AI commentary** appears when an accepted model reaction joins the verified description, even if it arrives after the next ball. The label tells you who wrote the reaction. Line length alone cannot tell you that.

Follow the [Workers AI REST setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) to create a scoped token. Put the account ID and token in the root `.env` and restart the worker. For the public site, add those two values and the model to the Render service running the AI worker. Each delivery has a verified description immediately. While a fan or admin has a visible match tab and for ten seconds after the last one leaves, the worker asks Granite once for a five-to-seven-word reaction and shares that line with every viewer. If the model times out, repeats a recent reaction or adds unsupported statistics, the verified description stays in place.

To measure quota usage, run `pnpm --filter @krikbuzz/worker... build` and then `pnpm --filter @krikbuzz/worker benchmark:commentary`. This optional benchmark sends 100 simulated deliveries to Cloudflare at the match cadence and spends real inference quota. It prints accepted reactions, timing and metered neurons. Review the sample for humor and accuracy. The daily projection assumes viewers all day and one attempt per ball. [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

## How the simulated match works

### What the admin button does

Sign in as admin, open the profile menu, and choose **Simulate the demo match**. On [the admin page](http://localhost:3000/admin/matches/demo), **Add delivery** plays one additional ball immediately. Use it to demonstrate a live update or advance play on demand. The automatic worker continues on its regular schedule.

The API checks the caller’s current admin role and records the manual action. Admin deliveries and scheduled deliveries go through the same scoring and storage transaction, so each gets its own increasing sequence number. Fans can watch, predict, chat, and use Ask with a regular account. [Admin route](apps/api/src/live/routes.ts) · [Delivery transaction](packages/db/src/matches.ts)

### Where the scores come from

A live cricket product usually subscribes to a provider’s score or ball-event feed. For the demo, the [cricket simulator](packages/cricket/src/fixture.ts) supplies the ball events locally. It has two fixed synthetic teams and uses the current game number and delivery sequence to produce repeatable outcomes such as a dot ball, a four, a wicket, a wide, or a no-ball. Gemini receives facts for commentary after a delivery commits. The [scoring code](packages/cricket/src/score.ts) calculates the result of each delivery.

- Add runs off the bat and extras to the team total. A wicket increases the wickets count.
- Six legal balls complete an over. Wides and no-balls add extras while leaving the legal-ball count where it was.
- The displayed over number shows completed overs and balls into the next over. `3.2` means three overs and two legal balls. Run rate is six times the runs divided by the legal balls played, and is unavailable before the first legal ball.

For example, if Coastal are **24/1 (3.2)**, a four takes them to **28/1 (3.3)**. A wide after that makes it **29/1 (3.3)**.

### What an innings and a run mean

1. An **innings** is one team’s turn to bat. In **Run 1**, Coastal Kings bat first. Their innings ends at 20 overs or 10 wickets.
2. Deccan Strikers bat second. Their target is Coastal’s total plus one. The game ends when Deccan reach the target, lose 10 wickets, or finish 20 overs. Level scores at the end are recorded as **Match tied**.
3. **Run 2** is the next full game. It begins on the next scheduled delivery, normally about 2.5 seconds after the result while the worker is running. The same teams play, with Deccan batting first. The first batting team alternates on later runs.

The match directory currently has **one demo card**. All these games reuse `/matches/demo`. The scoreboard briefly shows the winner or tie below the score. On the next game’s first delivery, it switches back to **Innings 1** with the new opening score. The game number is tracked internally. The top ten show cumulative points across every game. Expand a fan to see their settled picks, actual runs and points by game, innings and over. Your Predictions tab also keeps pending and void picks. Delivery sequence numbers continue across games so reconnects can replay in order.

You can read the internal game number and delivery sequence from the current snapshot in PowerShell.

```powershell
$snapshot = Invoke-RestMethod 'http://127.0.0.1:4000/api/matches/demo/snapshot'
$snapshot.score | Select-Object run, innings, battingTeam, runs, wickets, overs, result
$snapshot.head
```

### How a ball reaches the page

```mermaid
flowchart TD
    Tick["Core worker<br/>Scheduled delivery"] --> Append["Generate and score one delivery"]
    Admin["Admin selects Add delivery"] --> Gate["Fastify checks admin Bearer token"]
    Gate --> Append
    Append --> Commit["PostgreSQL transaction<br/>Save ball, score, outbox and jobs"]
    Commit --> Relay["Core worker relays outbox event"]
    Relay --> Valkey["Valkey pub/sub"]
    Valkey --> Hub["Fastify WebSocket hubs"]
    Commit --> Snapshot["HTTP snapshot and replay"]
    Snapshot --> Browser["Next.js match centre"]
    Hub --> Browser
    Commit --> AI["AI worker processes commentary and summary jobs"]
    AI --> Granite["Cloudflare Granite writes a short reaction"]
    AI --> Gemini["Gemini returns a structured choice"]
    Gemini --> AI
    AI --> Enrich["Save enrichment in PostgreSQL"]
    Enrich --> Relay
```

The first page load fetches a snapshot from the API. The browser then follows the WebSocket using its last applied sequence number. If it disconnects, the hub replays the missed balls in order before continuing live. AI processing runs separately from ball delivery.

### What gets stored

| Data | PostgreSQL storage |
| --- | --- |
| Accounts and sessions | `users`, `sessions`, and `access_tokens` hold accounts, roles, password hashes, and session state. |
| Match progress and scores | `matches` tracks the active game and delivery head. `match_runs` stores simulator state for each game. `deliveries` saves every ball and its updated score. |
| Predictions and points | `overs` tracks eligibility and final over runs. `predictions` stores one pick per user per game, innings, and over, plus its settled points. |
| Fan chat | `chat_messages` stores approved posts. The match page shows the latest 100 messages. |
| Enrichments | `delivery_commentary` and `innings_summaries` store commentary and summaries. |

Chat and predictions currently have no automatic expiry. Valkey carries live events and temporary rate-limit counters. PostgreSQL supplies durable history and replay. The hosted setup uses a separate Render PostgreSQL database. Local Docker records stay local unless explicitly migrated.

## Feature status

| Feature | Status and how to try it |
| --- | --- |
| Core auth and roles | Use the [interview logins](#interview-demo) to try both roles. Only admins can add deliveries. |
| Scoreboard and replay | Implemented. Open the demo in two tabs. Disconnect one tab for a few deliveries, then reconnect. |
| Next-over predictions | Implemented. Pick `0-5`, `6-10`, or `11+` before the over starts. A submission locks on the first ball. Settled predictions earn 10 points for an exact range, 3 for an adjacent range, and 0 otherwise. |
| Fan chat | Guests can read. Signed-in fans get five attempts per ten seconds. Local filters screen abusive language. Only messages approved by Gemini are saved and broadcast. A rejection returns `422`. If moderation is unavailable, `503` lets the fan retry with their draft intact. |
| AI commentary and Ask | Cloudflare or Gemini writes reactions. Gemini selects scorecard evidence for Ask. Common statistics are calculated from stored match data. |
| G1 · Two WebSocket hubs | Implemented and tested locally with 50 clients across two API instances. The two-instance test requires two running API replicas. |
| G2 · Three innings highlights | Implemented. Open **Scorecard** after an innings ends. Gemini selects from verified facts, with a match-data summary available during provider outages. |
| Bonus · Wicket notifications | Sign in and select **Turn on** under **Wicket alerts**. Allow browser notifications. Reload the match to check that **Turned on** stays highlighted. Select **Turn off** to stop future alerts for this match on this browser. **Turned off** appears in red. |
| Bonus · Offline scorecard | Implemented. Open **Scorecard** online first. A supported browser can reopen the saved scorecard offline. |
| Bonus · Voice Ask | Implemented. **Use voice** fills the question field when browser speech recognition is available. Review it before submitting. |
| Optional email OTP | Discussed as a future signup flow. Current signup issues a session once registration succeeds. |
| Public deployment | [Live match](https://krikbuzz-snowy.vercel.app/matches/demo) · [API health](https://krikbuzz-snowy.vercel.app/api/health) |

To generate a VAPID key pair locally, run the command below. Add both keys and your contact address to the root `.env`. The browser uses the public key to subscribe, and the worker uses the private key to sign push requests. Keep the private key server-side.

```powershell
pnpm.cmd --filter @krikbuzz/worker exec web-push generate-vapid-keys
```

## AI usage log

### During development

| Tool | Project use | How the work was checked |
| --- | --- | --- |
| OpenAI Codex | Helped research architecture, draft and revise code and documentation, and design contract, replay, and provider-failure tests. | Git history records the changes. The test suite and browser smoke checks verify the resulting behavior. |
| OpenAI ImageGen | Created the stadium image for the homepage and auth screens. | The image was checked in the responsive web layouts. [Stadium asset](apps/web/public/cricket-night.webp) |

### At runtime

| Feature | How the app uses AI | What the app keeps |
| --- | --- | --- |
| Ball commentary | Cloudflare Granite or Gemini writes a playful reaction. The app states the outcome from stored ball data and screens the reaction for extra claims and recent repeats. | `delivery_commentary` records the line, whether AI contributed, and the model used when present. |
| Innings summaries | Selects three highlights from facts calculated from the innings. | `innings_summaries` holds the published highlights for that innings. |
| Ask | Selects evidence for the question from verified scorecard facts retrieved for both innings. The server narrows the evidence by team or player and renders the selected facts. | The answer includes the delivery sequence used for the snapshot and the innings when the evidence belongs to just one. |
| Chat moderation | Local rules reject obvious abuse before Gemini reviews the remaining messages. A timeout or exhausted model quota leaves the message unpublished. | Approved posts record the moderation model. |

The default order is **Gemini 3.5 Flash-Lite → Gemini 3.6 Flash → Gemini 3.1 Flash-Lite**. The app respects cooldowns, switches models on quota or availability errors, and shares one deadline across attempts for an operation. If all models are unavailable, scores, match-data commentary, innings highlights, and common Ask questions still work. Previously approved chat stays readable. Check provider usage and quota in [Google AI Studio](https://aistudio.google.com/rate-limit).

## API contract

Clients can use the paths below on the API origin. The web app proxies HTTP under `/api` and opens WebSockets directly against the API server. Send `Authorization: Bearer <token>` for authenticated requests.

| Route | Access and result |
| --- | --- |
| `GET /api/health` | Public. Returns `{"status":"ok"}`. `GET /api/ready` checks PostgreSQL readiness. |
| `POST /api/auth/signup` | Public. Accepts `{email,password,name}` and returns `{token,user}` when the signup rules pass. |
| `POST /api/auth/login` | Public. Accepts `{email,password}` and returns `{token,user}`. |
| `GET /api/matches` | Public. Returns the match directory. |
| `GET /api/matches/:id/snapshot` | Public. Returns the score, recent balls, prediction target, and current head for page load. |
| `GET /api/matches/:id/balls?since=<seq>` | Public. Returns `{balls}` in order for every ball after `since` through the head observed at request start. |
| `/ws?matchId=<id>&since=<seq>` | Public WebSocket. Each data event has `type: "ball"` and an increasing integer `seq`. |
| `POST /api/matches/:id/predictions` | Bearer. Accepts `{innings,over,bucket}`. |
| `GET /api/matches/:id/leaderboard` | Public. All-time top ten by default. Use `?run=2` for game two. |
| `GET /api/matches/:id/leaderboard/:userId?offset=0` | Public. Up to 20 settled predictions, newest first. |
| `GET /api/matches/:id/predictions?scope=all&offset=0` | Bearer. Your predictions across games, 20 per page. |
| `POST /api/matches/:id/chat` | Bearer. Accepts `{text}` and publishes it after moderation approves. |
| `POST /api/matches/:id/ask` | Bearer. Accepts `{question}` and returns `{answer}` with score context when available. |
| `GET /api/matches/:id/push` | Returns the public push key when configured. |
| `POST /api/matches/:id/push` | Bearer. Registers the browser subscription with `{endpoint, keys}`. |
| `POST /api/matches/:id/push/status` | Bearer. Checks whether `{endpoint}` is subscribed for this account and match. |
| `DELETE /api/matches/:id/push` | Bearer. Stops alerts for the supplied `{endpoint}` on this match. |
| `POST /api/matches/:id/simulate` | Admin Bearer. Adds one immediate delivery. |

## Tests and verification

From the root, run the workspace checks.

```powershell
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd build
```

Set `AUTH_TEST_DATABASE_URL` and `MATCH_TEST_DATABASE_URL` to **separate, migrated test databases**. Start the live test database from a fresh migration so `demo` has no deliveries. Set `AUTH_TEST_REDIS_URL` to a test Valkey instance or dedicated test database. Run `pnpm db:migrate` with `DATABASE_URL` set to each test database before running `pnpm test`. The [CI workflow](.github/workflows/ci.yml) shows the full setup. Without these test variables, the integration suites skip.

The local suite tests the HTTP contract, login and roles, legal-ball scoring, prediction locks and settlement, chat moderation, and Gemini fallback. The live integration test runs two Fastify hubs with 50 clients, checks delivery within one second in that local run, and verifies exact reconnect replay. Tests use Gemini stubs to cover validation and rate limits. See [contract tests](apps/api/test/contract.test.ts), [live integration tests](apps/api/test/live.integration.test.ts), and [Gemini tests](packages/ai/test/gemini.test.mjs).

## Deployment

The [live site](https://krikbuzz-snowy.vercel.app) runs on Vercel. Render hosts the API, workers, PostgreSQL, and Valkey. Follow the [deployment runbook](docs/deployment.md) for configuration, verification, and recovery.
