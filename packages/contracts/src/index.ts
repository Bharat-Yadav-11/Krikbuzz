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
