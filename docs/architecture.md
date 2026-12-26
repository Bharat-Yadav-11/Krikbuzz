# Krikbuzz Live architecture

Krikbuzz’s architecture and production targets are based on the December 21, 2026 research. [goal.md](../goal.md) defines the public API and evaluation requirements. [README.md](../README.md) records the current feature and verification status, and the [deployment runbook](deployment.md) covers hosting and rollout.

## Stack and rationale

| Area                  | Decision                                                                                                 | Rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                   | Next.js App Router, React, strict TypeScript, Tailwind CSS                                               | Server-render the shell and initial match view. Use client components for live state and interactive panels. [Next.js production guide](https://nextjs.org/docs/app/guides/production-checklist)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| HTTP and WebSockets   | Node.js 24 LTS, Fastify, native WebSockets via `ws`                                                    | One long-running Node service can own the REST endpoints and socket rooms. Native frames match the evaluator. App-owned schemas validate and serialize HTTP payloads. [Node releases](https://nodejs.org/en/about/previous-releases), [Fastify validation](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/), [ws](https://github.com/websockets/ws)                                                                                                                                                                                                                                                                                                                       |
| Durable data          | Managed PostgreSQL, `pg` and Drizzle with checked-in SQL migrations                                    | Atomic score and ball writes, unique predictions, and joins on users, innings and standings fit relational constraints. MongoDB supports multi-document transactions, but this model uses cross-record invariants and relational reporting throughout. [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html), [Drizzle transactions](https://orm.drizzle.team/docs/transactions), [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/)                                                                                                                                                                                                 |
| Shared realtime state | Render Key Value, a Redis-compatible Valkey service, with `ioredis`                                    | Pub/Sub distributes events to both hubs. Atomic rate limits work across replicas. PostgreSQL supplies replay because Pub/Sub can drop notifications. [Render Key Value](https://render.com/docs/key-value), [Redis Pub/Sub](https://redis.io/docs/latest/develop/pubsub/)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Authentication        | Email/password, Argon2id, opaque Bearer tokens                                                           | The evaluator calls credential endpoints and accepts Bearer tokens. Opaque tokens enable direct server revocation. JWT with bcrypt would require a signing and revocation policy, and Clerk would add its own session and verification flow to the direct credential contract. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), [OWASP sessions](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [Clerk sessions](https://clerk.com/docs/nextjs/reference/objects/session)                                                                                                                        |
| AI                    | Gemini 3.5 Flash-Lite, with Gemini 3.6 Flash and 3.1 Flash-Lite as fallbacks | Gemini returns structured results for commentary, summaries, Ask and chat moderation. Models that return quota or availability errors cool down per process. Each operation has one deadline across all model attempts. Moderation has its own concurrency cap and circuit breaker. Verify model lifecycle and quotas at deploy. [Gemini structured outputs](https://aistudio.google.com/docs/structured-output), [Gemini rate limits](https://aistudio.google.com/docs/rate-limits) |
| Jobs                  | PostgreSQL outbox and leased job tables, independent workers                                             | Commit the delivery and its background work together. Indexed due-work queries and deterministic keys support retry without a separate queue at launch. [PostgreSQL queue locking](https://www.postgresql.org/docs/current/sql-select.html)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Hosting               | Vercel for Next.js. Render for HTTP, WebSockets, workers and data                                        | Vercel supports WebSockets with a function duration limit. Render supports continuous workers and has no fixed socket duration. Co-locate the backend and data in Singapore, set dynamic Vercel rendering to `sin1`, and measure from India. [Vercel WebSockets](https://vercel.com/docs/functions/websockets), [Vercel regions](https://vercel.com/docs/regions), [Render WebSockets](https://render.com/docs/websocket), [Render workers](https://render.com/docs/background-workers), [Render regions](https://render.com/docs/regions)                                                                                                                                                        |

## System diagram

```mermaid
flowchart LR
    Browser["Fan or admin browser"] -->|HTTPS| Web["Next.js on Vercel"]
    Web -->|HTTP API proxy and server reads| API
    Browser <-->|Direct WSS| API
    subgraph Backend["Render in Singapore"]
        API["Fastify and ws<br/>Two API replicas"] <-->|Accounts, snapshots, history and writes| PG[("PostgreSQL 17")]
        Core["Core workers<br/>Simulator, relay and settlement"] <-->|Deliveries, outbox and jobs| PG
        AI["AI worker<br/>Commentary, summaries and wicket alerts"] <-->|Jobs and enrichments| PG
        Core -->|Publish committed events| KV[("Valkey")]
        KV -->|Pub/sub to both hubs| API
        API -->|Rate-limit counters| KV
    end
    API -->|Moderation and Ask evidence selection| Gemini["Gemini API"]
    AI -->|Commentary and innings highlights| Gemini
    AI -->|Wicket notification| Push["Browser push service"]
    Push --> Browser
```

The Blueprint configures two always-on HTTP and hub replicas, two core worker instances, and one AI worker. Both core workers can try a scheduled tick. PostgreSQL’s due time and row lock decide which worker commits the delivery. The core worker also relays the outbox and settles predictions. The AI worker handles commentary, summaries, and wicket notifications independently of the scoring transaction.

`app.<domain>` hosts Next.js and rewrites HTTP `/api/*` to a fixed Render origin. `api.<domain>` exposes REST plus `/ws` on one origin for the evaluator. Browser WebSockets go directly to Render. Cache the public shell and static assets on Vercel. Fetch live snapshots dynamically with `no-store` and a bounded timeout. Preview web deployments target staging. [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Trade-offs

| Decision | Benefit | Trade-off |
| --- | --- | --- |
| Vercel web app and always-on Render backend | Next.js serves the UI while the API owns long-lived sockets and workers keep the demo moving independently of website traffic. | Two hosting surfaces to configure, monitor, and release. Each web origin must be allowed by the API. |
| PostgreSQL for state, replay, and the outbox | A delivery, updated match state, and background work commit together. Reconnects can read the committed sequence even during a Valkey outage. | The match row serializes writes for each game. The outbox relay can repeat a notification, so hubs deduplicate by sequence. |
| Valkey for Pub/Sub and rate limits | Both hubs get fast notifications and share request limits. | Pub/Sub notifications are transient. Active hubs reconcile missing events from PostgreSQL. |
| Email and password with opaque sessions | Direct API callers get the required Bearer tokens, and role changes and sign-out can revoke database-backed sessions. | The project owns password handling, session rotation, and abuse protections. Email OTP and password reset are future account flows. |
| One continuous synthetic match | The demo is reproducible without a live cricket feed and preserves one public URL and replay sequence. | The homepage currently has one match card, and each result is shown briefly before the next game. A real feed integration would need event mapping, stable provider IDs, correction handling, and backfill. |
| Gemini for several AI features | One provider key and constrained outputs keep the integration small and keep verified numbers in app code. | Features compete for model quota. Cooldowns and model fallback reduce interruption, and match-data responses keep scoring and common answers available when the models are exhausted. Chat approval remains a prerequisite for publishing. |

## Web pages and UX

| URL                                   | Contents                                                                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `/`                                 | Match directory with live, upcoming and completed status. Link to the clearly labelled `demo` match.                     |
| `/matches/[id]`                     | Match centre with runs, wickets, overs, run rate, chase target, connection status and recent delivery feed.                |
| `/matches/[id]?tab=scorecard` | Batting and bowling figures, extras, and three highlights after an innings. The scorecard API accepts an optional historical `run` query. |
| `/matches/[id]?tab=predictions`     | Eligible over and buckets, submission and lock states, and settlement result.                                              |
| `/matches/[id]?tab=leaderboard` | All-time top ten with settled pick history. Pass `?run=N` to filter the leaderboard. |
| `/matches/[id]?tab=chat`            | Approved room messages, composer, pending moderation and rejection states.                                                 |
| `/matches/[id]?tab=ask`             | Suggested questions, input and grounded answers with innings and as-of sequence.                                           |
| `/login`, `/signup` | Sign-in and signup, shared password validation, and safe return navigation. The header profile menu holds sign-out. |
| `/admin/matches/[id]` | Add one immediate delivery with server-side admin authorization. |

Guests can watch and read public chat, predictions require a fan account, and posting chat and Ask require a session. Give tabs semantic keyboard controls, clear focus, labelled inputs and loading/empty/error states. Keep the last score with its timestamp during reconnect. Avoid announcing every ball to screen readers by default. Disable stale prediction forms until the current run and available over are confirmed. Use one match-scoped client state store shared by the panels.

## Repository and code boundaries

```text
apps/web/            Next.js rendering, React state and fan interactions
apps/api/            Fastify routes, identity checks and WebSocket rooms
apps/worker/         Simulator, notification relay, settlement and AI commands
packages/contracts/  HTTP schemas, response types, password rules and event payloads
packages/cricket/    Pure cricket rules, score reducer and prediction scoring
packages/db/         Drizzle schema, SQL migrations and durable data access
packages/ai/         Gemini requests, moderation and grounded match outputs
apps/api/test/       HTTP contract, auth and live integration tests
packages/*/test/     Cricket scoring and Gemini fallback tests
```

The pnpm workspace and lockfile bind the apps and packages together. Docker Compose starts PostgreSQL and Valkey locally. Shared contracts carry types and portable validation to the browser. Fastify validates HTTP payloads with JSON Schema. The AI package requests structured JSON and checks the returned values against each feature’s expected shape. Tests use provider doubles. Real-provider checks belong in the deployment smoke test.

## Required API contract

| Endpoint                                   | Access       | Behaviour                                                                                                                                     |
| ------------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                        | Public       | HTTP 200 with exactly `{"status":"ok"}`. A separate readiness check governs traffic.                                                        |
| `POST /api/auth/signup` | Public | Accept `{email,password,name}` and return `{token,user}` for a valid signup. The new user is a fan. |
| `POST /api/auth/login`                   | Public       | Accept `{email,password}` and return `{token,user}`.                                                                                      |
| `GET /api/matches`                       | Public       | Return matches, including ID `demo`.                                                                                                        |
| `GET /api/matches/:id/balls?since=<seq>` | Public       | Return `{"balls":[...]}` in ascending order for every ball above `since` through the head observed at request start. Default `since=0`. |
| `GET /ws?matchId=<id>&since=<seq>`       | Public       | Native WebSocket. Each data frame contains `{"type":"ball","seq":101,...}`. Replay all missed balls before live delivery.                   |
| `POST /api/matches/:id/predictions`      | Bearer       | Accept `{innings,over,bucket}`. Buckets are `0-5`, `6-10` and `11+`.                                                                  |
| `GET /api/matches/:id/leaderboard`       | Public       | Rank the top ten across games. An explicit run filters the scores.                                                                        |
| `POST /api/matches/:id/chat`             | Bearer       | Accept `{text}`. Return `422` for rejected content and `429` for throttling.                                                            |
| `POST /api/matches/:id/ask`              | Bearer       | Accept `{question}` and return `{answer}`. Optionally add innings and as-of metadata.                                                     |
| `POST /api/matches/:id/simulate`         | Admin Bearer | Request one immediate delivery through the simulator's normal write path. Support an optional idempotency key.                                |

The API also serves the snapshot, scorecard, paginated all-time and current-run prediction history, chat history, commentary, and push subscription endpoints. Session routes include refresh, sign-out, and `/api/auth/me`. Use `/ws/room?matchId=<id>` for chat, commentary, summary, and leaderboard notifications. The main `/ws` stream carries balls. The client merges chat by chat sequence and commentary by delivery sequence, then refreshes visible panels to recover missed room events.

Validate cursors as safe nonnegative integers. Use `400` for malformed input, `401` for invalid sessions, `403` for insufficient role, `404` for missing matches, `409` for conflicting predictions/stale runs and `503` for temporary dependency problems. Include stable error codes and request IDs. Stream large REST replay responses in the same JSON shape via keyset batches with backpressure. Bound concurrent cold replays and let interrupted clients retry. Keep a separate paged endpoint for opening the UI without downloading the complete history.

## Identity, backend validation and permissions

Normalize email and enforce uniqueness in PostgreSQL. Use a maintained Argon2id library, start with OWASP's baseline parameters, and tune with load tests. Bound input size and hash concurrency. Use generic login errors, rate limits on account and trusted ingress identity, and `Cache-Control: no-store` for session responses. [OWASP authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

The signup checklist and Fastify route share [the password policy](../packages/contracts/src/index.ts). The API requires at least ten characters with an uppercase letter, lowercase letter, number, and special character before hashing or creating a user. Login continues to verify the existing Argon2id hash for every account. New users start as fans. Operators grant admin roles through the role command, which revokes existing sessions.

Start with 15-minute opaque access tokens and a rotating refresh session with a 30-day absolute expiry. Store token digests, expiry and revocation data. Keep browser access tokens in memory and use a host-only `HttpOnly; Secure; SameSite=Lax` refresh cookie scoped to auth on the web origin. Validate origin on session creation and cookie-authenticated mutations. Coordinate concurrent refresh across tabs and handle ordinary rotation races. Revoke the session family on logout and password reset. The direct API always accepts the returned Bearer token. [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

Read current roles on protected writes. Provision admin through a private operator command, use shorter admin sessions, and audit role changes and simulation actions. Keep reset and verification tokens single-use with expiration. Issue the fan token immediately on signup to preserve the evaluator's flow. Apply body and origin checks before I/O, state-dependent validation inside transactions, and database constraints as the final guard. Independently replay stored deliveries in an audit job and alert if projections diverge. Validate provider responses before publishing. Escape user and model text, allow raw originless public WebSocket clients under rate caps, and trust forwarding headers only from configured ingress. Redact credentials, tokens, chat bodies and AI inputs from application logs.

## Data model and scoring invariants

| Tables                                         | Keys and responsibilities                                                                                                                                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`, `sessions`, `access_tokens`, `role_changes` | Unique normalized email and role, Argon2id hash, session and access-token digests, expiry and revocation, and a record of role changes. |
| `matches`, `match_runs` | Public match ID, current game number, delivery head and due time. Each `(match_id, run)` has a saved fixture state with innings totals, batter positions, and the result. |
| `overs` | Key `(match_id, run, innings, number)`. Stores actual over runs, open/locked/complete/void status, and the settlement flag. |
| `deliveries` | Key `(match_id, seq)`. Indexed by game and innings for history. Each event stores players, bat runs, extras, legality, boundary or wicket, and the score immediately after the ball. |
| `predictions` | Unique `(match_id, run, innings, over, user_id)`. Stores the fan’s bucket and settled points. Standings sum all settled awards for the match ID unless the caller selects a game. |
| `chat_rooms`, `chat_messages` | Room head and approved posts with per-room sequence, author, message, moderation model, and timestamp. Chat uses its own room lock. |
| `delivery_commentary`, `innings_summaries` | Commentary by `(match_id, seq)` stores its text, generated flag, and model when available. Three published highlights are stored by `(match_id, run, innings)`. |
| `outbox`, `jobs`, `simulation_audit` | Durable events, leased background work, and audit records of manual deliveries. |
| `push_subscriptions`, `push_receipts` | Opt-in device endpoints and processed wicket deliveries per subscription. |

The [Drizzle schema](../packages/db/src/schema.ts) defines these tables. Locally, the Compose volume preserves PostgreSQL across container stops. Render PostgreSQL owns hosted records. Approved chat and predictions have no automatic expiry in the current app. Chat reads return at most 100 messages per page. Predictions and scorecards remain associated with their original game.

The [simulator](../packages/cricket/src/fixture.ts) generates repeatable deliveries from the public match’s next sequence and current game number. The [score reducer](../packages/cricket/src/score.ts) adds bat runs and extras, increases wickets when applicable, and increments the legal-ball count for balls other than wides and no-balls. At 14 legal balls the display is `2.2` overs and run rate is `6 × runs ÷ 14`. Run rate is unavailable before the first legal delivery. [MCC Laws of Cricket, Laws 17, 21 and 22](https://www.lords.org/getmedia/a4ef9f77-2a25-4f5b-a286-4601f08e6334/Laws-of-Cricket-2017-Code-4th-Edition-%282026%29_5.pdf)

One append transaction takes a row lock on the match, validates the expected simulator step, changes affected over rows in stable order, allocates `seq = head + 1`, inserts the delivery, updates the projections and inserts outbox and job rows. A rollback leaves the previous head intact. Network calls and settlement of large prediction sets run outside this transaction. PostgreSQL row locking orders concurrent writers against the same match state. [PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html)

### Always-live simulator

- The seed creates one public match, `demo`. While healthy, the core worker records a delivery about every 2.5 seconds. A restart resumes the persisted match state and due time.
- A run is a complete T20 game. Run 1 begins with Coastal Kings batting against Deccan Strikers. The first innings ends at 20 overs or 10 wickets. In the second innings, the chase ends at the target, 20 overs, or 10 wickets. Equal scores at the end are a tie. Coastal bat first on odd runs and Deccan on even runs.
- The result is stored on the last ball and briefly appears below the live score. On the next delivery the simulator increments the run number, starts Innings 1 with fresh totals, and keeps the same URL and increasing sequence. Predictions lock per run. Standings carry points forward across runs.
- The admin **Add delivery** action inserts one ball immediately and preserves the next scheduled time. Fastify checks the admin token, and the [database transaction](../packages/db/src/matches.ts) checks the current role again and records the action. Manual and scheduled writes use the same row lock and scorer. An idempotency key lets an admin retry without adding a duplicate ball.

### Prediction locking and settlement

- Number innings and overs from 1. Offer over 1 before play, then the next playable over during the current over or between overs. One over is eligible at any instant. Expose its run ID, innings and over in the snapshot. The browser sends the run ID in an optional header to reject stale submissions at rollover. Contract callers without the header are evaluated against the active run.
- Use a shared lock on the eligible over row for prediction writes and an exclusive lock for first-delivery changes. Check eligibility under the lock and rely on the unique constraint for concurrent duplicates. The first delivery locks the over even if it is a wide or no-ball. Close over eligibility on innings/run transitions in the same writer transaction. A retried request cannot overwrite the chosen bucket.
- Settle an over after six legal deliveries. Include extras in the run total. The ordered bucket distance yields 10 points for exact, 3 for adjacent and 0 otherwise. Void predictions on overs that never start or end early with the innings. Locking and scoring are separate states.
- Enqueue settlement in the ball transaction. Use a set-based worker transaction to award each prediction once, update standings, mark the over settled and create the notification. Sort by points, then exact hits, then stable user ID. Show the settlement watermark. At a scale that makes one settlement transaction too large, compute awards in idempotent chunks and publish one complete standings version.

## WebSocket replay and one-second path

1. Wake the relay after the ball commit. The durable outbox is the retry record. The relay publishes per-match notifications through Redis. Claims are leased and retryable. A crash after publish can produce a duplicate, so meaning is keyed by match and sequence.
2. Each hub dispatches per active match from one shared ordered buffer. If a notification arrives ahead, fetch missing rows from the primary. Redis reconnect and active-room head reconciliation also trigger repair, including a lost tail event with no later notification. Start with checks about every 250 ms, batched per hub and staggered. Fetch durable rows once per hub and match where possible.
3. On connection, attach a buffering listener before reading committed head `H`. Replay `(since, H]` in order from the ring or indexed keyset reads. Use one socket send queue. Drop buffered copies already replayed, then drain consecutive deliveries above `H`, filling gaps from storage. Switch the listener from replay to live in the same serialized queue so a delivery racing the handoff cannot leapfrog.
4. An initial snapshot includes score, run, eligible over and head from one database snapshot. The client connects with that head. On reconnect it sends the last **applied** sequence, discards duplicates and retries on gaps. A new page loads a fresh snapshot or restores a snapshot and cursor saved together. Ahead-of-head cursors yield an invalid cursor error and a fresh snapshot.
5. Use protocol ping/pong, reconnect backoff with jitter, bounded output buffers and controlled connection draining. Close a slow socket when its queue limit is exceeded so the client can resume from its applied sequence. Deduplicate shared replay reads, cap concurrent cold replays and preserve live capacity during restarts.

If the client saw `100` and the head is now `102`, the hub sends `101` and `102` before buffered `103`. The logs and independent AI work stay outside that delivery path. This yields once-per-sequence application under normal replay and retry.

## Chat moderation and AI

### Fan chat

- Enforce five attempts per rolling ten seconds per user across rooms via an atomic Redis script using server time and unique attempt IDs. Apply text and byte bounds first. Return `429` with retry delay for excess requests.
- Reject common profanity, masked variants and abusive abbreviations at the client and API. Exclude matching legacy messages from public history and live fan-out. Classify the remaining text with Gemini using a dedicated policy prompt and a boolean JSON verdict. Treat unclassified messages as unpublished and preserve the draft while showing a retry message. Apply a 6-second deadline across model attempts, a concurrency cap, and a circuit breaker. Return `422` for rejected or safety-blocked text and `503` when the classifier, rate limiter, or verdict is unavailable. Save approved messages and their outbox events in the same transaction. The composer shows the sender that moderation is in progress. The stored idempotency key prevents duplicate messages from a repeated request. Verify moderation quality in English, Hindi, and Hinglish during public release testing. [Gemini content response](https://ai.google.dev/api/generate-content)

### Commentary and innings summaries

- Every committed delivery, including extras, queues a shared commentary job. The worker joins a screened AI reaction to the verified outcome. It stores the line with its model and broadcasts the same line through the auxiliary room. Score updates are independent of inference.
- The browser sends visible heartbeats every three seconds on the main feed. Each hub publishes one ten-second Redis lease per match. The last hide or close starts a ten-second grace period. Missing heartbeats expire even if the socket stays connected. Room subscriptions and feed readers without explicit visibility never renew a lease.
- The worker requires a visible audience by default. The explicit `COMMENTARY_EVERY_BALL=true` setting enables every-delivery evaluation during idle periods too. Missing presence saves a match call without invoking a model. Granite jobs expire after four delivery intervals. The worker sends at most one Granite request per job, even on a timeout or lease recovery. An accepted model response upgrades the same delivery and the UI protects it against stale snapshots.
- The worker gives Workers AI six seconds for a five-to-seven-word reaction capped at 18 output tokens and screens the aside for length, unsupported statistics and recent repeats. Invalid output, timeouts and provider cooldowns keep the verified delivery description and leave Gemini quota for interactive features. Without Cloudflare credentials, Gemini retains its bounded retries unless `GEMINI_BALL_COMMENTARY=false`.
- An innings-ending delivery queues a summary job. The worker computes verified candidate highlights, accepts three distinct indices from Gemini, and falls back to three calculated highlights during provider outages. PostgreSQL stores the published text under the match, run, and innings, and the scorecard displays it.

### Ask the Match

1. Read the current run and delivery head from the match snapshot. Retrieve deliveries from both innings through that head and reuse the scorecard calculation for team and player figures.
2. Narrow the evidence by team alias, player name, and explicit innings. Check the simulated lineup so a player with no recorded figures can be distinguished from an unrelated name. A question about Coastal Kings can reach their innings while Deccan Strikers are batting.
3. Give Gemini the question and the relevant evidence with numeric IDs. Accept up to three valid IDs and render their verified sentences. The model can choose the evidence and answer style. The app supplies every name and number from stored facts. A local fallback covers common questions when Gemini is unavailable.
4. Return `{answer}` and the snapshot sequence when evidence supports the answer. Repeated supported questions get some variation in phrasing while the underlying figures stay the same. Access, context size and model time stay bounded.

## Deployment and operations

- **Provisioning.** Create a Vercel project rooted at `apps/web`, a Render web service with two replicas, core and AI worker services, paid PostgreSQL with HA/PITR, and private Key Value. Keep staging resources, databases, provider quotas and domains separate. Add transactional email for account workflows and an OpenTelemetry-compatible logs/metrics destination. Set `DATABASE_URL`, `REDIS_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, email settings and origin settings only on the services that need them. Set `GEMINI_BALL_COMMENTARY=false` on the AI worker to use commentary built from match data when the free tier cannot sustain one request per delivery. Validate config at startup. Restrict `NEXT_PUBLIC_*` to values intended for browsers.
- **Release.** Run checked-in migrations once per release with a restricted migration identity. Use expand/contract migrations so old replicas and long-lived sockets can coexist with new ones. Drain hub replicas gradually and exercise reconnects in staging. Publish the live site, API and WebSocket base URLs with setup instructions when implementation is ready. Keep a rollback path across compatible schemas.
- **Recovery.** Exercise database failover and restore and record recovery point and time. Render HA uses asynchronous replication, so distinguish routine reconnect from a database incident that loses acknowledged writes. If an incident recovers a stale head, stop writes and reconcile the published history before serving it again. If reconstruction is impossible, explicitly reset the affected public timeline and invalidate old cursors. Keep encrypted disaster backups outside the primary region and test restoration. [Render Postgres HA](https://render.com/docs/postgresql-high-availability), [Render Postgres backups](https://render.com/docs/postgresql-backups)
- **Observability.** Keep liveness cheap and use database/schema readiness and shutdown state to govern routing. Track simulator tick lag, commit and relay delay, hub event-loop lag, receive latency, replay gaps, slow sockets, DB pool saturation, moderation deadlines, oldest outbox/AI job, and model spend. Alert separately on Redis or AI degradation so the app can keep serving stored scores. Use structured request IDs and sequences for debugging, with low-cardinality metric labels.
- **Performance acceptance.** With 50 connected clients across two hubs, every measured ball must reach each healthy client within 1 second and in order. Measure from the start of delivery creation to receipt, and separately measure scheduled tick delay and commit-to-receipt with synchronized clocks or a shared harness. Start with budgets of 150 ms for scheduling and commit, 250 ms for relay or gap detection, 100 ms for hub work, and 500 ms for transit and client scheduling. Monitor production p99 under one second on the healthy path and track replay and outage recovery separately. Test Indian locations and mobile profiles. Offline and impaired clients catch up by sequence when connectivity recovers.
- **Scale.** At 100,000 fans, a 600-byte ball frame every three seconds is about 20 MB/s of ball payload. Transport overhead, chat and replay add to that. Socket memory, event-loop lag and egress are likely first constraints, alongside database pressure from synchronized reconnects or prediction writes. Encode once per hub, share recent replay reads, reserve ball traffic capacity and size hubs from socket, bandwidth and lag measurements. Budget database pools across replicas and stress-test reconnects and over locks at peak. If India transit or fleet capacity becomes limiting, evaluate Mumbai-based containers or regional fan-out with one authoritative writer. [AWS ECS with an Application Load Balancer](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/alb.html)
- **Cost and retention.** Budget fixed costs for Vercel, Render instances, HA PostgreSQL and Key Value, then add email, observability, egress and AI. At 2.5-second cadence expect about 1.04 million commentary jobs per 30 days and 12.6 million deliveries per year. Price AI using observed input/output tokens, retries and current rates. Isolate feature quotas and set cost alerts. Plan online indexed history for older sequences, including partitioning by sequence ranges if storage or query performance warrants it. Keep the `since` contract able to retrieve old demo balls. Expire processed jobs, sessions and chat according to explicit retention policies. [Render pricing](https://render.com/pricing), [Vercel pricing](https://vercel.com/pricing), [Gemini pricing](https://aistudio.google.com/docs/pricing)
- **Bonus features.** Wicket push notifications consume committed wicket events through a worker and deduplicate by ball and subscription. A PWA can cache a timestamped public scorecard and resume with a valid cursor when online. Voice Ask uses opt-in transcription and submits the text through the same grounded Ask endpoint.

## Implementation and verification

| Order | Work                                                                  | Exit criteria                                                                                                                |
| ----- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1     | Workspace, PostgreSQL schema, cricket reducer, sessions and contracts | Clean migrations, scoring fixtures, route contract and auth/role tests.                                                      |
| 2     | Simulator, ball replay, hubs and live centre                          | Continuous demo, persisted scoreboards, cross-replica 50-client test and deterministic replay-race coverage.                 |
| 3     | Predictions, settlement and standings                                 | Duplicate and lock races pass. Settlement is idempotent across restarts, extras and innings rollover.                        |
| 4     | Moderated chat, background commentary and Ask                         | Distributed chat rate limit, moderation rejection, provider fallback, fact checks and stable ball latency during AI failure. |
| 5     | Production deployment                                                 | Public live URLs, mobile and keyboard journeys, failover/restore drill, verified monitoring and runbooks.                    |

Use Vitest for cricket and domain rules, real PostgreSQL and Valkey for integration tests, Playwright for browser flows, and k6 for WebSocket load. Cover dropped tail notifications, reconnect during replay and rollover, duplicate/reordered messages, relay failure after commit and after publish, slow sockets, prediction timing, AI timeouts and admin denial. CI runs frozen install, types, lint, build, migrations, and contract/integration checks. Run higher-capacity and reconnect-storm tests in staging and keep the measurements with release records. [Grafana k6 WebSockets](https://grafana.com/docs/k6/latest/javascript-api/k6-websockets/)

## Repository rules

- Prefer clear names and cohesive modules. Comment where the reason, invariant or trade-off needs explaining. Keep comments short and natural.
- Ignore dependencies, generated output, real environment files, and local credentials. Commit the lockfile, migrations and placeholder-only example env files. Check staged changes for credentials.
- Preserve the public evaluation contract and verify it through the normal entry points. Keep architecture, API documentation, migrations and runbooks aligned with implementation.
