export type Harness = "codex" | "claude-code" | "pi" | "opencode" | "grok" | "copilot";

export type Usage = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite1h: number;
  output: number;
  reasoning: number;
};

export type Thread = {
  id: string;
  parentId: string | null;
  name: string | null;
  agentType: string | null;
  spawnedByToolCallId: string | null;
};

export type TurnTrigger = "prompt" | "command" | "notification" | "agent_message";

export type Turn = {
  id: string;
  threadId: string;
  model?: string | null;
  trigger: TurnTrigger;
  promptText: string | null;
  startedAt: number;
  endedAt: number | null;
  outcome: "completed" | "interrupted" | "error" | "unknown";
};

export const UNNAMED_MODELS: ReadonlySet<string> = new Set(["unknown", "compaction"]);

type Measurement = {
  id: string;
  threadId: string;
  turnId: string | null;
  provider: string;
  model: string;
  effort: string | null;
  startedAt: number | null;
  startInferred: boolean;
  endedAt: number;
  usage: Usage;
  stopReason: string | null;
  purpose: "turn" | "compaction";
  reportedCostUsd: number | null;
  compaction?: { trigger: string; preTokens: number; postTokens: number; estimated: boolean };
};

export type ModelCall = Measurement & (
  | { kind?: "call" }
  | {
      kind: "turn_aggregate";
      purpose: "turn";
      compaction?: never;
      callCount: number;
      apiDurationMs: number;
      callDurationsMs?: number[];
      contextObservation: { tokens: number; at: number } | null;
      modelUsages: { provider: string; model: string; callCount: number; usage: Usage }[];
      reportedCostUsd: number;
    }
);

export type ToolCall = {
  id: string;
  threadId: string;
  turnId: string | null;
  name: string;
  category: string;
  shellCategory: string | null;
  command: string | null;
  description: string | null;
  origin: "model" | "user";
  startedAt: number | null;
  endedAt: number | null;
  status: "ok" | "failed" | "unknown";
  spawnsThreadId: string | null;
  paths: string[];
  lines: string | null;
  web: WebUse | null;
  resultChars: number | null;
  resultLines: number | null;
  resultWords: number | null;
};

export type WebAction = "search" | "open" | "find" | "other";

export type WebUse = { action: WebAction; target: string | null };

export type SkillUse = {
  turnId: string | null;
  threadId: string;
  skill: string;
  mechanism: "tool" | "mention" | "command" | "file_read";
};

export type Incident = {
  turnId: string | null;
  threadId: string;
  at: number;
  kind: string;
  detail: string | null;
};

export type CompactionEvent = {
  threadId: string;
  turnId: string | null;
  startedAt: number;
  endedAt: number;
  trigger: string;
  preTokens: number;
  postTokens: number;
};

export type QuotaReading = {
  threadId: string;
  at: number;
  provider: string;
  plan: string | null;
  windowMinutes: number;
  usedPercent: number;
  resetsAt: number;
};

export type SessionResult = {
  status: "complete" | "checkpoint" | "blocked";
  pullRequest: string | null;
  headSha: string | null;
};

export type Session = {
  harness: Harness;
  id: string;
  title: string | null;
  cwd: string | null;
  startGit?: { commit?: string; branch?: string; repository?: string; at: number };
  branches?: string[];
  harnessVersion: string | null;
  contextLimit?: number | null;
  threads: Thread[];
  turns: Turn[];
  modelCalls: ModelCall[];
  toolCalls: ToolCall[];
  skills: SkillUse[];
  incidents: Incident[];
  compactions: CompactionEvent[];
  quotaReadings: QuotaReading[];
  reportedCostUsd: number | null;
  result?: SessionResult | null;
  launchRecord?: LaunchRecord | null;
};

export type LaunchRecord = { skill: string | null; parent: { harness: string; id: string } | null; plan?: string | null; repo?: string; commit?: string };

export const emptyUsage = (): Usage => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cacheWrite1h: 0,
  output: 0,
  reasoning: 0,
});

export function emptySession(harness: Harness, id: string): Session {
  return {
    harness,
    id,
    title: null,
    cwd: null,
    harnessVersion: null,
    threads: [],
    turns: [],
    modelCalls: [],
    toolCalls: [],
    skills: [],
    incidents: [],
    compactions: [],
    quotaReadings: [],
    reportedCostUsd: null,
    result: null,
  };
}
