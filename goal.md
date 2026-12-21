# Krikbuzz Live: A Live Cricket Match Centre with AI

**Role:** Full Stack Developer  
**Challenge:** Build

## 1. Overview

India watches cricket on its phone. When a match is on, millions of fans open the same screen at the same second. The score must update in under a second for everyone, a fan who loses network connectivity must catch up without missing a ball, and the app should feel alive with commentary, predictions, and chat.

Build **Krikbuzz Live**: a real-time cricket match centre that fans would want to keep open throughout a match.

## 2. Expected Architecture

The application should consist of the following components:

- **Web Client:** A mobile-first interface featuring a live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat, and an "Ask the Match" feature.
- **API:** Handles authentication, matches, predictions, chat, and AI-powered questions and answers.
- **WebSocket Hub:** Broadcasts every ball to all connected fans watching a particular match.
- **Ball Simulator:** A custom-built simulator that drives an always-live demo match with ID `demo`, producing at least one ball every 3 seconds and looping forever.
- **Persistent Storage:** Stores users, deliveries, predictions, and chat messages.
- **LLM Integration:** Uses an LLM for commentary generation, question answering, and chat moderation. Supported options include Gemini, Groq, OpenRouter, Bedrock, or similar providers.

## 3. Suggested Tech Stack

Any technology stack can be used. The following options are suggested:

| Layer | Suggested Technologies |
|---|---|
| Frontend | Next.js or React |
| Backend | Node.js (Express or NestJS), Python (FastAPI), or Java (Spring Boot) |
| Database | PostgreSQL or MongoDB |
| WebSockets | `ws`, Socket.IO, or native WebSockets |
| Pub/Sub | Redis for horizontal scaling |
| AI/LLM | Gemini, Groq, OpenRouter, AWS Bedrock, or similar |

## 4. Required API Contract

The implementation must follow the following API contract because the evaluation tests will use these endpoints.

### 4.1 Health Check

**Endpoint:** `GET /api/health`

**Expected Response:**

```json
{
  "status": "ok"
}
```

### 4.2 Authentication

**Sign Up**

`POST /api/auth/signup`

Request Body:

```json
{
  "email": "user@example.com",
  "password": "password123",
  "name": "John Doe"
}
```

**Login**

`POST /api/auth/login`

Request Body:

```json
{
  "email": "user@example.com",
  "password": "password123"
}
```

**Expected Response for Both:**

```json
{
  "token": "...",
  "user": {}
}
```

Authentication must use Bearer tokens.

### 4.3 Matches

**Get All Matches**

`GET /api/matches`

**Get Ball-by-Ball Data**

`GET /api/matches/:id/balls?since=<seq>`

Expected Response:

```json
{
  "balls": []
}
```

The endpoint must return every ball with a sequence number greater than the supplied `since` value.

### 4.4 WebSocket

**Connection Endpoint:**

```text
/ws?matchId=<id>&since=<seq>
```

Requirements:

- Every ball must be sent as a JSON message.
- Every message must have `"type": "ball"`.
- Every ball must contain an increasing integer `"seq"`.
- Reconnecting clients must receive all missed balls in sequence order before receiving new live events.

Example message:

```json
{
  "type": "ball",
  "seq": 101
}
```

### 4.5 Predictions

**Endpoint:** `POST /api/matches/:id/predictions`

Request Body:

```json
{
  "innings": 1,
  "over": 5,
  "bucket": "6-10"
}
```

Valid prediction buckets:

- `0-5`
- `6-10`
- `11+`

### 4.6 Leaderboard

**Endpoint:** `GET /api/matches/:id/leaderboard`

Returns the leaderboard containing fan prediction scores.

### 4.7 Fan Chat

**Endpoint:** `POST /api/matches/:id/chat`

Request Body:

```json
{
  "text": "What a fantastic shot!"
}
```

### 4.8 Ask the Match

**Endpoint:** `POST /api/matches/:id/ask`

Request Body:

```json
{
  "question": "Who is the top scorer?"
}
```

Expected Response:

```json
{
  "answer": "..."
}
```

Answers must be grounded in stored match data. The system must not invent statistics and should refuse questions that cannot be answered using available data.

### 4.9 Simulate Match

**Endpoint:** `POST /api/matches/:id/simulate`

This endpoint must be accessible to administrators only.

## 5. Core Requirements

### M1. Authentication and Roles

- Implement user registration and login.
- Support two roles: `fan` and `admin`.
- Enforce role-based access control on the server.
- Protect restricted endpoints using Bearer token authentication.

### M2. Live Feed and Scoreboard

- Every delivery must be persisted with a unique, monotonically increasing sequence number.
- Maintain an accurate scoreboard containing:
  - Total runs
  - Wickets
  - Overs
  - Run rate
- Overs must count legal deliveries only.
- The scoreboard must remain correct after every delivery.

### M3. Real-Time Updates and Reconnection

- Use WebSockets to broadcast every delivery to all connected fans watching a match.
- Every connected client should receive ball updates within 1 second.
- Support reconnecting clients using their last received sequence number (`seq`).
- On reconnection, replay every missed ball in the correct order before delivering new live events.
- Ensure that no balls are lost or delivered out of order during reconnection.

### M4. Predictions and Leaderboard

- Fans must predict the runs scored in the next over.
- Predictions must be submitted before the over starts.
- Lock predictions automatically when the over begins.
- Allow only one prediction per fan per over.
- Supported prediction buckets:
  - `0-5`
  - `6-10`
  - `11+`
- Score predictions after the over finishes:
  - **10 points:** Correct prediction bucket.
  - **3 points:** Adjacent prediction bucket.
  - **0 points:** Incorrect prediction.
- Update the leaderboard with the latest prediction scores.

### M5. Fan Chat and Moderation

- Implement real-time chat for each match.
- Limit users to 5 messages per 10 seconds.
- Integrate AI-powered content moderation.
- Block abusive messages and return HTTP `422` when moderation rejects a message.
- Ensure moderation does not compromise the responsiveness of the chat system.

### M6. AI Features

#### A. AI Ball-by-Ball Commentary

- Generate one line of AI commentary for every delivery.
- Commentary must be generated exclusively from the corresponding ball data.
- AI commentary generation must happen asynchronously.
- AI processing must never block or delay the live ball broadcast.
- Commentary should be stored and associated with the corresponding delivery.

#### B. Ask the Match

Implement an AI-powered question-answering feature that allows fans to ask questions about the ongoing match.

Example questions:

- Who is the top scorer?
- How many runs has the batting team scored?
- How many wickets have fallen?
- What is the current run rate?
- Who scored the most boundaries?

Requirements:

- Answers must be grounded in stored match data.
- Use database queries or verified calculations to retrieve statistics.
- The LLM should explain the retrieved information rather than independently inventing statistics.
- Never fabricate numbers or player statistics.
- Refuse questions when the required information is unavailable in the stored data.

### M7. Product Quality and User Experience

- Build a responsive, mobile-first interface.
- Provide clear loading states.
- Handle empty states appropriately.
- Display meaningful error messages.
- Support keyboard navigation.
- Follow basic screen-reader accessibility practices.
- Maintain a consistent and polished UI across devices.

## 6. Good-to-Have Features

### G1. Horizontal WebSocket Scaling

- Support scaling the WebSocket hub across at least two backend instances.
- Use Redis Pub/Sub to distribute match events between instances.
- Ensure that fans connected to different instances receive the same live updates.

### G2. AI Innings Summary

- Generate an AI-powered innings summary when an innings ends.
- Include three important highlights from the innings.
- Generate highlights using stored match data.

## 7. Bonus Features

The following features can provide additional evaluation points:

- **Push Notifications:** Send notifications when a wicket falls.
- **Progressive Web App (PWA):** Support offline access to the scorecard.
- **Voice Ask the Match:** Allow fans to ask match-related questions using voice input.

## 8. Evaluation Checklist

| Evaluation Area | What Will Be Evaluated | Points |
|---|---|---:|
| Authentication and Roles | Secure authentication and server-side role enforcement | 10 |
| Live Feed and Data Model | Sequenced balls, replay functionality, and accurate scorecard | 12 |
| Real-Time Updates | 50-client live test, delivery to every client within 1 second, and reconnect replay | 20 |
| Predictions and Leaderboard | Prediction locking, scoring, and prevention of duplicate predictions | 15 |
| Fan Chat | Real-time messaging, rate limiting, and AI moderation | 10 |
| AI Features | Grounded commentary, accurate answers, and appropriate guardrails | 18 |
| Engineering | Contract tests, unit tests, documentation, commits, and user experience | 15 |
| **Total** | | **100** |
| Bonus | Any successfully implemented and working bonus feature | **+30** |

## 9. Evaluation and Walkthrough Questions

During the walkthrough, the following engineering questions may be asked:

1. **Reconnection Handling:** How does a reconnecting fan receive all missed balls without losing or duplicating events?
2. **AI Hallucination Prevention:** How do you prevent the AI from inventing match statistics or providing incorrect numerical answers?
3. **Scalability:** What would become the first bottleneck when the application reaches 100,000 concurrent fans?
4. **Real-Time Reliability:** How do you guarantee that all connected clients receive ball updates within one second?
5. **WebSocket Scaling:** How does Redis Pub/Sub enable broadcasting across multiple WebSocket server instances?
6. **Prediction Consistency:** How do you prevent duplicate predictions and ensure predictions are locked at the correct time?
7. **AI Performance:** How do you ensure AI commentary generation never delays live match updates?

---

## 10. Final Objective

Build **Krikbuzz Live** as a production-quality, real-time cricket match centre with a reliable backend, scalable WebSocket infrastructure, persistent data storage, accurate match statistics, interactive fan engagement, and grounded AI capabilities.

The application should be fully functional, responsive, well-tested, documented, and deployed with a publicly accessible live demo.

**Primary focus:** Reliability, real-time performance, data consistency, scalability, security, and overall product quality.