export type HealthResponse = { status: "ok" };

export const healthResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status"],
  properties: { status: { const: "ok" } }
} as const;

export const matchStatuses = ["scheduled", "live", "complete"] as const;
export type MatchStatus = (typeof matchStatuses)[number];

export type MatchSummary = {
  id: string;
  title: string;
  simulated: boolean;
  status: MatchStatus;
};

export type MatchesResponse = { matches: MatchSummary[] };

export const matchesResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["matches"],
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "title", "simulated", "status"],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          simulated: { type: "boolean" },
          status: { type: "string", enum: matchStatuses }
        }
      }
    }
  }
} as const;

export const userRoles = ["fan", "admin"] as const;
export type UserRole = (typeof userRoles)[number];
export type AuthUser = { id: string; email: string; name: string; role: UserRole };
export type AuthResponse = { token: string; user: AuthUser };
export type LoginInput = { email: string; password: string };
export type SignupInput = LoginInput & { name: string };

export const signupPasswordRules = [
  { label: "At least 10 characters", test: (password: string) => Array.from(password).length >= 10 },
  { label: "One uppercase letter", test: (password: string) => /\p{Lu}/u.test(password) },
  { label: "One lowercase letter", test: (password: string) => /\p{Ll}/u.test(password) },
  { label: "One number", test: (password: string) => /\p{Nd}/u.test(password) },
  { label: "One special character", test: (password: string) => /[\p{P}\p{S}]/u.test(password) }
] as const;

export type DeliveryScore = {
  batRuns: number;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  wicket: boolean;
};

export type Scoreboard = {
  run: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number | null;
  target: number | null;
  inningsComplete: boolean;
  result: string | null;
};

export type BallEvent = DeliveryScore & {
  type: "ball";
  seq: number;
  run: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  legal: boolean;
  batter: string;
  bowler: string;
  boundary: 4 | 6 | null;
  recordedAt: string;
  score: Scoreboard;
};

export const predictionBuckets = ["0-5", "6-10", "11+"] as const;
export type PredictionBucket = (typeof predictionBuckets)[number];
export type PredictionTarget = { run: number; innings: 1 | 2; over: number };
export type MatchSnapshot = {
  match: MatchSummary;
  head: number;
  score: Scoreboard | null;
  predictionTarget: PredictionTarget | null;
  balls: BallEvent[];
};

export type LeaderboardEntry = { rank: number; userId: string; name: string; points: number; exactHits: number };
export type ChatMessage = { seq: number; name: string; text: string; sentAt: string };
export type MatchComment = { seq: number; text: string; generated: boolean };
export type InningsSummary = { run: number; innings: number; highlights: string[] };
export type RoomEvent =
  | { type: "chat"; message: ChatMessage }
  | { type: "commentary"; comment: MatchComment }
  | { type: "leaderboard"; run: number }
  | { type: "innings-summary"; summary: InningsSummary };

export const ballChannel = (namespace: string, matchId: string) => `${namespace}:balls:${matchId}`;
export const roomChannel = (namespace: string, matchId: string) => `${namespace}:room:${matchId}`;
export const audienceKey = (namespace: string, matchId: string) => `${namespace}:audience:${matchId}`;

export function trustedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return false;
    return ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"].includes(url.hostname)
      || url.hostname.endsWith(".notify.windows.com") || url.hostname.endsWith(".push.apple.com");
  } catch { return false; }
}
